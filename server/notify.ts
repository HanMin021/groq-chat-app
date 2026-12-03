// Email notifications for agents and customers.
//
// How emails are sent depends on server/.env:
//   - SMTP_HOST not set: nothing is sent; the email is printed in the API window.
//   - SMTP_HOST=ethereal: sent to a free Ethereal test inbox (nobody real gets
//     it); the API window prints a link to view each email in the browser.
//   - SMTP_HOST=<server>: sent for real through that SMTP server.
//
// Sending never blocks or breaks the request that caused it: failures are
// only logged.

import nodemailer, { type Transporter } from 'nodemailer';
import { agentWantsEmail, getCaseForEmail, listAgentEmails } from './cases.js';
import { caseFromReplyAddress, caseMessageId, caseReplyAddress } from './replyAddress.js';
import { markFailed, markSent, queueRetry, takeDueEmails } from './outbox.js';

// ---------- Building the emails (no database or network: easy to test) ----------

export type CaseForEmail = {
  id: number;
  title: string;
  severity: string;
  category: string;
  status: string;
  assignedEmail: string | null;
  customerEmail: string | null;
  // The agent who last replied on the case (for cases nobody is assigned to).
  lastAgentEmail?: string | null;
};

// replyTo is set on customer emails when replying by email is turned on.
export type Email = { to: string; subject: string; text: string; html: string; replyTo?: string };

const CATEGORY_NAMES: Record<string, string> = {
  login: 'Login & accounts',
  audio: 'Audio & call quality',
  routing: 'Routing & queues',
  reports: 'Reports & dashboards',
  upgrades: 'Upgrades & patches',
  licences: 'Licences & contracts',
  other: 'Other',
};

// Case titles are written by customers, so they must never be read as HTML.
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// A link that opens the agent dashboard on this case (after logging in).
export function caseLink(appUrl: string, caseId: number): string {
  return `${appUrl.replace(/\/+$/, '')}/?case=${caseId}`;
}

export const STATUS_NAMES: Record<string, string> = {
  open: 'Open',
  in_progress: 'In progress',
  resolved: 'Resolved',
  closed: 'Closed',
};

function capitalise(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

type Audience = 'agent' | 'customer';

const FOOTERS: Record<Audience, string> = {
  agent: 'Avaya Support Assistant (prototype). You get this email because you are a support agent.',
  customer: 'Avaya Support Assistant (prototype). You get this email because you opened this support case.',
};

// One email layout for every notification. Only the case number, title and
// a few short details are included: messages, descriptions and email
// addresses stay in the app, behind the login.
function caseEmail(
  to: string,
  subject: string,
  intro: string,
  c: CaseForEmail,
  appUrl: string,
  audience: Audience = 'agent',
  replyTo?: string
): Email {
  const link = caseLink(appUrl, c.id);
  const severity = capitalise(c.severity);
  const category = CATEGORY_NAMES[c.category] ?? 'Other';
  const status = STATUS_NAMES[c.status] ?? c.status;
  const footer = FOOTERS[audience];
  const replyHint = replyTo
    ? 'You can reply to this email to answer on the case. Please write your reply above the old message.'
    : '';

  // Agents need to know how serious the case is; customers want its status.
  const details =
    audience === 'agent'
      ? [`Severity: ${severity}`, `Category: ${category}`]
      : [`Status: ${status}`];
  const detailsHtml =
    audience === 'agent'
      ? `Severity: <strong>${escapeHtml(severity)}</strong> &middot; Category: ${escapeHtml(category)}`
      : `Status: <strong>${escapeHtml(status)}</strong>`;

  const text = [
    intro,
    '',
    `Case #${c.id}: ${c.title}`,
    ...details,
    '',
    `Open the case: ${link}`,
    ...(replyHint ? ['', replyHint] : []),
    '',
    footer,
  ].join('\n');

  const html = `<!doctype html>
<html><body style="margin:0;padding:24px;background:#f1f5f9;font-family:Segoe UI,Arial,sans-serif;color:#0f172a">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:24px;border:1px solid #e2e8f0">
    <p style="margin:0 0 16px;font-size:15px">${escapeHtml(intro)}</p>
    <p style="margin:0 0 4px;font-size:17px;font-weight:600">Case #${c.id}: ${escapeHtml(c.title)}</p>
    <p style="margin:0 0 20px;font-size:14px;color:#475569">${detailsHtml}</p>
    <a href="${escapeHtml(link)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-size:14px;font-weight:600">Open the case</a>
    ${replyHint ? `<p style="margin:16px 0 0;font-size:13px;color:#475569">${escapeHtml(replyHint)}</p>` : ''}
    <p style="margin:24px 0 0;font-size:12px;color:#94a3b8">${escapeHtml(footer)}</p>
  </div>
</body></html>`;

  return replyTo ? { to, subject, text, html, replyTo } : { to, subject, text, html };
}

export function caseAssignedEmail(to: string, c: CaseForEmail, appUrl: string): Email {
  const urgent = c.severity === 'urgent' ? '[URGENT] ' : '';
  return caseEmail(
    to,
    `${urgent}Case #${c.id} assigned to you: ${c.title}`,
    'A support case has been assigned to you.',
    c,
    appUrl
  );
}

export function customerReplyEmail(to: string, c: CaseForEmail, appUrl: string): Email {
  return caseEmail(
    to,
    `Customer replied on case #${c.id}: ${c.title}`,
    c.assignedEmail
      ? 'The customer has sent a new message on a case assigned to you.'
      : 'The customer has sent a new message on a case you replied to. Nobody is assigned to this case yet.',
    c,
    appUrl
  );
}

export function urgentUnassignedEmail(to: string, c: CaseForEmail, appUrl: string): Email {
  return caseEmail(
    to,
    `[URGENT] Unassigned case #${c.id}: ${c.title}`,
    'An urgent case has arrived and no agent has the skill for its category, so it was not assigned. Please pick it up.',
    c,
    appUrl
  );
}

// ---------- Emails to the customer who opened the case ----------

const STATUS_INTROS: Record<string, string> = {
  open: 'Your support case has been reopened. A support agent will look at it again.',
  in_progress: 'A support agent is now working on your case.',
  resolved:
    'Your case has been marked as resolved. If the problem is not fixed, reply on the case to let us know. You can also rate the help you got.',
  closed: 'Your case has been closed. If you need more help, please open a new case.',
};

// c.status must already be the new status.
// A closed case takes no more messages, so its emails offer no reply.
function customerReplyTo(c: CaseForEmail, replyTo?: string): string | undefined {
  return c.status === 'closed' ? undefined : replyTo;
}

export function caseStatusEmail(
  to: string,
  c: CaseForEmail,
  appUrl: string,
  replyTo?: string
): Email {
  const status = STATUS_NAMES[c.status] ?? c.status;
  return caseEmail(
    to,
    `Your case #${c.id} is now ${status}: ${c.title}`,
    STATUS_INTROS[c.status] ?? `The status of your case is now ${status}.`,
    c,
    appUrl,
    'customer',
    customerReplyTo(c, replyTo)
  );
}

export function agentReplyEmail(
  to: string,
  c: CaseForEmail,
  appUrl: string,
  replyTo?: string
): Email {
  return caseEmail(
    to,
    `New reply on your case #${c.id}: ${c.title}`,
    'A support agent has replied on your case. Open it to read the reply and answer.',
    c,
    appUrl,
    'customer',
    customerReplyTo(c, replyTo)
  );
}

// A duplicate case was merged into another one. c is the main case.
export function caseMergedEmail(
  to: string,
  c: CaseForEmail,
  duplicateId: number,
  appUrl: string,
  replyTo?: string
): Email {
  return caseEmail(
    to,
    `Your case #${duplicateId} is now part of case #${c.id}: ${c.title}`,
    `Your case #${duplicateId} was about the same problem as case #${c.id}, so we have combined them. ` +
      `All your messages and files are now in case #${c.id}. Please continue there.`,
    c,
    appUrl,
    'customer',
    customerReplyTo(c, replyTo)
  );
}

// ---------- Sending ----------

let transportPromise: Promise<Transporter | null> | undefined;

// Tests send through their own transport (a fake inbox) instead of SMTP.
export function useTransport(transport: Transporter | null): void {
  transportPromise = Promise.resolve(transport);
}

// Created once, on the first email.
function getTransport(): Promise<Transporter | null> {
  if (!transportPromise) {
    transportPromise = (async () => {
      const host = process.env.SMTP_HOST?.trim();
      if (!host) return null;
      if (host === 'ethereal') {
        const account = await nodemailer.createTestAccount();
        console.log(`[email] Using an Ethereal test inbox (${account.user}).`);
        return nodemailer.createTransport({
          host: account.smtp.host,
          port: account.smtp.port,
          secure: account.smtp.secure,
          auth: { user: account.user, pass: account.pass },
        });
      }
      return nodemailer.createTransport({
        host,
        port: Number(process.env.SMTP_PORT) || 587,
        secure: process.env.SMTP_SECURE === 'true',
        auth: process.env.SMTP_USER
          ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
          : undefined,
      });
    })();
  }
  return transportPromise;
}

// Sends one email. Returns false when sending is turned off (no SMTP_HOST);
// throws when the mail server fails.
async function deliver(email: Email): Promise<boolean> {
  const transport = await getTransport();
  if (!transport) {
    console.log(`[email] (not sent: SMTP_HOST is not set) To: ${email.to} | ${email.subject}`);
    return false;
  }
  // A customer email that can be replied to gets a Message-ID carrying the
  // case's reply code. Email programs copy it into the reply's In-Reply-To,
  // so a reply is recognised even when it is not sent to the reply address.
  const caseId = email.replyTo ? caseFromReplyAddress(email.replyTo) : null;
  const info = await transport.sendMail({
    from: process.env.MAIL_FROM || 'Avaya Support Assistant <no-reply@example.com>',
    ...email,
    ...(caseId !== null ? { messageId: caseMessageId(caseId) } : {}),
  });
  const preview = nodemailer.getTestMessageUrl(info);
  console.log(
    `[email] Sent to ${email.to} | ${email.subject}${preview ? ` | View: ${preview}` : ''}`
  );
  return true;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// Sends an email. If the mail server fails, the email is saved and
// retryDueEmails tries it again later.
async function send(email: Email): Promise<void> {
  try {
    await deliver(email);
  } catch (err) {
    console.error(`[email] Could not send to ${email.to}, will try again later:`, errorMessage(err));
    try {
      await queueRetry(email, err);
    } catch (saveErr) {
      console.error('[email] Could not save the email to try again:', saveErr);
    }
  }
}

// Tries again the saved emails that are due. index.ts runs this every minute.
export async function retryDueEmails(): Promise<void> {
  if (!(await getTransport())) return;
  for (const email of await takeDueEmails()) {
    try {
      await deliver(email);
      await markSent(email.id);
      console.log(`[email] Sent on try ${email.attempts + 1}.`);
    } catch (err) {
      const gaveUp = await markFailed(email.id, email.attempts, err);
      console.error(
        `[email] Try ${email.attempts + 1} failed for ${email.to}${gaveUp ? '; giving up' : ''}:`,
        errorMessage(err)
      );
    }
  }
}

// The website address used in links. Defaults to the first CLIENT_ORIGIN.
function appUrl(): string {
  return (
    process.env.APP_URL?.trim() ||
    (process.env.CLIENT_ORIGIN ?? 'http://localhost:5173').split(',')[0]!.trim()
  );
}

// Runs a notification in the background. Routes do not wait for the returned
// promise (the request never waits for email); tests do, to check the result.
// It never rejects.
function inBackground(work: () => Promise<void>): Promise<void> {
  return work().catch((err) => console.error('[email] Notification failed:', err));
}

// ---------- The notifications ----------

// A case was assigned to an agent (automatically or by another agent).
export function notifyCaseAssigned(caseId: number): Promise<void> {
  return inBackground(async () => {
    const c = await getCaseForEmail(caseId);
    if (!c?.assignedEmail) return;
    if (!(await agentWantsEmail(c.assignedEmail, 'caseAssigned'))) return;
    await send(caseAssignedEmail(c.assignedEmail, c, appUrl()));
  });
}

// At most one "customer replied" email per case in this many minutes, so a
// customer sending several short messages does not flood the agent's inbox.
export const REPLY_EMAIL_GAP_MS = 10 * 60 * 1000;
const lastReplyEmail = new Map<number, number>();

export function shouldEmailReply(
  caseId: number,
  now: number,
  sent: Map<number, number> = lastReplyEmail
): boolean {
  const last = sent.get(caseId);
  if (last !== undefined && now - last < REPLY_EMAIL_GAP_MS) return false;
  sent.set(caseId, now);
  return true;
}

// The customer replied on a case that is assigned to an agent.
export function notifyCustomerReply(caseId: number): Promise<void> {
  return inBackground(async () => {
    const c = await getCaseForEmail(caseId);
    // The assigned agent; if nobody is assigned, the agent who last replied.
    const to = c?.assignedEmail ?? c?.lastAgentEmail;
    if (!c || !to) return;
    if (!(await agentWantsEmail(to, 'customerReply'))) return;
    if (!shouldEmailReply(caseId, Date.now())) return;
    await send(customerReplyEmail(to, c, appUrl()));
  });
}

// An agent changed the status of a case: tell the customer.
export function notifyCaseStatusChanged(caseId: number): Promise<void> {
  return inBackground(async () => {
    const c = await getCaseForEmail(caseId);
    if (!c?.customerEmail) return;
    await send(caseStatusEmail(c.customerEmail, c, appUrl(), caseReplyAddress(c.id)));
  });
}

// A duplicate case was merged into targetId: tell the customer.
export function notifyCaseMerged(duplicateId: number, targetId: number): Promise<void> {
  return inBackground(async () => {
    const c = await getCaseForEmail(targetId);
    if (!c?.customerEmail) return;
    await send(caseMergedEmail(c.customerEmail, c, duplicateId, appUrl(), caseReplyAddress(c.id)));
  });
}

// Same waiting time as for agents, kept separately so a customer's reply and
// an agent's reply on the same case do not hold each other back.
const lastAgentReplyEmail = new Map<number, number>();

// An agent replied on a case: tell the customer.
export function notifyAgentReply(caseId: number): Promise<void> {
  return inBackground(async () => {
    const c = await getCaseForEmail(caseId);
    if (!c?.customerEmail) return;
    if (!shouldEmailReply(caseId, Date.now(), lastAgentReplyEmail)) return;
    await send(agentReplyEmail(c.customerEmail, c, appUrl(), caseReplyAddress(c.id)));
  });
}

// An urgent case could not be assigned: tell every agent who wants to know.
export function notifyUrgentUnassigned(caseId: number): Promise<void> {
  return inBackground(async () => {
    const c = await getCaseForEmail(caseId);
    if (!c || c.assignedEmail) return;
    const agents = await listAgentEmails('urgentUnassigned');
    for (const to of agents) {
      await send(urgentUnassignedEmail(to, c, appUrl()));
    }
  });
}

// ---------- Password reset ----------

export function passwordResetEmail(to: string, link: string, minutes: number): Email {
  const intro =
    'Someone asked to reset the password for your Avaya Support Assistant account. ' +
    'If it was you, use the button below to choose a new password.';
  const warning = `The link works once, for ${minutes} minutes. If you did not ask for this, ignore this email: your password stays the same.`;
  const footer = 'Avaya Support Assistant (prototype).';
  const text = [intro, '', `Choose a new password: ${link}`, '', warning, '', footer].join('\n');
  const html = `<!doctype html>
<html><body style="margin:0;padding:24px;background:#f1f5f9;font-family:Segoe UI,Arial,sans-serif;color:#0f172a">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:24px;border:1px solid #e2e8f0">
    <p style="margin:0 0 20px;font-size:15px">${escapeHtml(intro)}</p>
    <a href="${escapeHtml(link)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-size:14px;font-weight:600">Choose a new password</a>
    <p style="margin:20px 0 0;font-size:13px;color:#475569">${escapeHtml(warning)}</p>
    <p style="margin:24px 0 0;font-size:12px;color:#94a3b8">${escapeHtml(footer)}</p>
  </div>
</body></html>`;
  return { to, subject: 'Reset your password', text, html };
}

// Sends the reset link. Runs in the background; never rejects.
export function notifyPasswordReset(to: string, link: string, minutes: number): Promise<void> {
  return inBackground(() => send(passwordResetEmail(to, link, minutes)));
}

// The website address, for links built outside this file.
export function websiteAddress(): string {
  return appUrl();
}
