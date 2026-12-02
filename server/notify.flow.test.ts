// End-to-end email test: runs the real notifications and sends each email
// through nodemailer into a fake inbox, so it checks the finished email
// (addresses, subject, links, HTML) without a network or a database.

import nodemailer, { type SendMailOptions, type Transporter } from 'nodemailer';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentEmailKind } from './cases.js';
import type { CaseForEmail } from './notify.js';
import type { OutboxEmail } from './outbox.js';

// A pretend database: one case, two agents and their email settings.
const db = vi.hoisted(() => ({
  cases: new Map<number, CaseForEmail>(),
  agents: new Map<string, Record<string, boolean>>(),
}));

vi.mock('./cases.js', () => ({
  getCaseForEmail: async (id: number) => db.cases.get(id) ?? null,
  listAgentEmails: async (kind: AgentEmailKind) =>
    [...db.agents].filter(([, s]) => s[kind] !== false).map(([email]) => email),
  agentWantsEmail: async (email: string, kind: AgentEmailKind) =>
    db.agents.has(email) && db.agents.get(email)![kind] !== false,
}));

// A pretend email_outbox table. Every waiting email counts as due.
type OutboxRow = { id: number; email: OutboxEmail; attempts: number; status: string; error: string };
const outbox = vi.hoisted(() => ({ rows: [] as OutboxRow[] }));

vi.mock('./outbox.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./outbox.js')>();
  return {
    ...real,
    queueRetry: async (email: OutboxEmail, err: unknown) => {
      outbox.rows.push({
        id: outbox.rows.length + 1,
        email,
        attempts: 1,
        status: 'waiting',
        error: real.errorText(err),
      });
    },
    takeDueEmails: async () =>
      outbox.rows
        .filter((r) => r.status === 'waiting')
        .map((r) => ({ ...r.email, id: r.id, attempts: r.attempts })),
    markSent: async (id: number) => {
      const row = outbox.rows.find((r) => r.id === id)!;
      row.status = 'sent';
      row.attempts += 1;
    },
    markFailed: async (id: number, attempts: number, err: unknown) => {
      const row = outbox.rows.find((r) => r.id === id)!;
      row.attempts = attempts + 1;
      row.error = real.errorText(err);
      const gaveUp = real.retryWait(row.attempts) === null;
      row.status = gaveUp ? 'failed' : 'waiting';
      return gaveUp;
    },
  };
});

const {
  notifyAgentReply,
  notifyCaseAssigned,
  notifyCaseStatusChanged,
  notifyCustomerReply,
  notifyUrgentUnassigned,
  retryDueEmails,
  useTransport,
} = await import('./notify.js');
const { MAX_ATTEMPTS } = await import('./outbox.js');
const { caseFromReference, caseFromReplyAddress } = await import('./replyAddress.js');

type Received = {
  to: string;
  from: string;
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
  raw: string;
};
let inbox: Received[] = [];

// A real nodemailer transport that builds the whole email but keeps it in
// memory instead of sending it.
const transport = nodemailer.createTransport({ streamTransport: true, buffer: true });
const realSend = transport.sendMail.bind(transport);
transport.sendMail = (async (mail: SendMailOptions) => {
  const info = await realSend(mail);
  inbox.push({
    to: String(mail.to),
    from: String(mail.from),
    subject: String(mail.subject),
    text: String(mail.text),
    html: String(mail.html),
    replyTo: mail.replyTo ? String(mail.replyTo) : undefined,
    raw: (info.message as Buffer).toString(),
  });
  return info;
}) as typeof transport.sendMail;

let nextId = 100;
function addCase(c: Partial<CaseForEmail> = {}): CaseForEmail {
  const full: CaseForEmail = {
    id: nextId++,
    title: 'Calls drop after 30 seconds',
    severity: 'high',
    category: 'audio',
    status: 'open',
    assignedEmail: 'sam@example.com',
    customerEmail: 'customer@example.com',
    ...c,
  };
  db.cases.set(full.id, full);
  return full;
}

beforeEach(() => {
  inbox = [];
  outbox.rows = [];
  delete process.env.INBOUND_ADDRESS;
  process.env.JWT_SECRET = 'test-secret-for-reply-addresses';
  db.cases.clear();
  db.agents.clear();
  db.agents.set('sam@example.com', {});
  db.agents.set('lee@example.com', {});
  process.env.APP_URL = 'https://support.example.com';
  process.env.MAIL_FROM = 'Avaya Support <support@example.com>';
  useTransport(transport);
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterAll(() => {
  useTransport(null);
  vi.restoreAllMocks();
});

describe('email flow', () => {
  it('sends the assigned agent a complete email with a working link', async () => {
    const c = addCase({ title: 'Audio <b>gone</b> & more' });
    await notifyCaseAssigned(c.id);

    expect(inbox).toHaveLength(1);
    const mail = inbox[0]!;
    expect(mail.to).toBe('sam@example.com');
    expect(mail.from).toBe('Avaya Support <support@example.com>');
    expect(mail.subject).toBe(`Case #${c.id} assigned to you: Audio <b>gone</b> & more`);
    expect(mail.text).toContain(`https://support.example.com/?case=${c.id}`);
    // The customer's title is shown as text, never as HTML.
    expect(mail.html).toContain('Audio &lt;b&gt;gone&lt;/b&gt; &amp; more');
    expect(mail.html).not.toContain('<b>gone</b>');
    // The built email has both a plain-text and an HTML part.
    expect(mail.raw).toContain('Content-Type: text/plain');
    expect(mail.raw).toContain('Content-Type: text/html');
  });

  it('does not email an agent who turned that email off', async () => {
    db.agents.set('sam@example.com', { caseAssigned: false });
    await notifyCaseAssigned(addCase().id);
    expect(inbox).toHaveLength(0);
  });

  it('sends nothing for an unassigned case', async () => {
    await notifyCaseAssigned(addCase({ assignedEmail: null }).id);
    expect(inbox).toHaveLength(0);
  });

  it('tells only the agents who want urgent unassigned cases', async () => {
    db.agents.set('lee@example.com', { urgentUnassigned: false });
    const c = addCase({ severity: 'urgent', assignedEmail: null });
    await notifyUrgentUnassigned(c.id);

    expect(inbox.map((m) => m.to)).toEqual(['sam@example.com']);
    expect(inbox[0]!.subject).toMatch(/^\[URGENT\] Unassigned case/);
  });

  it('sends one "customer replied" email for several quick replies', async () => {
    const c = addCase();
    await notifyCustomerReply(c.id);
    await notifyCustomerReply(c.id);
    await notifyCustomerReply(c.id);
    expect(inbox).toHaveLength(1);
    expect(inbox[0]!.subject).toContain('Customer replied');
  });

  it('tells the agent who last replied when nobody is assigned', async () => {
    const c = addCase({ assignedEmail: null, lastAgentEmail: 'lee@example.com' });
    await notifyCustomerReply(c.id);

    expect(inbox.map((m) => m.to)).toEqual(['lee@example.com']);
    expect(inbox[0]!.text).toContain('Nobody is assigned to this case yet.');
  });

  it('sends no "customer replied" email when no agent is assigned or has replied', async () => {
    await notifyCustomerReply(addCase({ assignedEmail: null, lastAgentEmail: null }).id);
    expect(inbox).toHaveLength(0);
  });

  it('respects the "customer replied" setting', async () => {
    db.agents.set('sam@example.com', { customerReply: false });
    await notifyCustomerReply(addCase().id);
    expect(inbox).toHaveLength(0);
  });

  it('tells the customer when the status changes, without agent details', async () => {
    const c = addCase({ status: 'resolved' });
    await notifyCaseStatusChanged(c.id);

    expect(inbox).toHaveLength(1);
    const mail = inbox[0]!;
    expect(mail.to).toBe('customer@example.com');
    expect(mail.subject).toContain('is now Resolved');
    expect(mail.text).toContain('Status: Resolved');
    expect(mail.text).not.toContain('Severity');
  });

  it('tells the customer about an agent reply, whatever the agent settings', async () => {
    db.agents.set('sam@example.com', { customerReply: false, caseAssigned: false });
    await notifyAgentReply(addCase().id);
    expect(inbox.map((m) => m.to)).toEqual(['customer@example.com']);
  });

  it('gives customer emails a reply address when replying by email is on', async () => {
    process.env.INBOUND_ADDRESS = 'support@example.com';
    const c = addCase();
    await notifyAgentReply(c.id);

    const mail = inbox[0]!;
    expect(mail.replyTo).toMatch(new RegExp(`^support\\+case-${c.id}-[0-9a-f]{12}@example\\.com$`));
    expect(caseFromReplyAddress(mail.replyTo!)).toBe(c.id);
    expect(mail.raw).toMatch(/^Reply-To: support\+case-/m);
    expect(mail.text).toContain('You can reply to this email');
    // The Message-ID carries the case code too, for replies Gmail sends elsewhere.
    const messageId = /^Message-ID:\s*(<[^>]+>)/im.exec(mail.raw)?.[1] ?? '';
    expect(messageId, mail.raw.slice(0, 600)).not.toBe('');
    expect(caseFromReference(messageId)).toBe(c.id);
  });

  it('gives no reply address when replying by email is off, or the case is closed', async () => {
    await notifyAgentReply(addCase().id);
    process.env.INBOUND_ADDRESS = 'support@example.com';
    await notifyCaseStatusChanged(addCase({ status: 'closed' }).id);

    expect(inbox).toHaveLength(2);
    for (const mail of inbox) {
      expect(mail.replyTo).toBeUndefined();
      expect(mail.text).not.toContain('reply to this email');
    }
  });

  it('never gives agents a reply address', async () => {
    process.env.INBOUND_ADDRESS = 'support@example.com';
    await notifyCaseAssigned(addCase().id);
    expect(inbox[0]!.replyTo).toBeUndefined();
  });
});

describe('trying failed emails again', () => {
  const failing = {
    sendMail: async () => {
      throw new Error('SMTP down');
    },
  } as unknown as Transporter;

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('saves an email that failed, without breaking the request', async () => {
    useTransport(failing);
    const c = addCase();
    await expect(notifyCaseAssigned(c.id)).resolves.toBeUndefined();

    expect(outbox.rows).toHaveLength(1);
    expect(outbox.rows[0]).toMatchObject({ attempts: 1, status: 'waiting', error: 'SMTP down' });
    expect(outbox.rows[0]!.email.to).toBe('sam@example.com');
  });

  it('sends the saved email once the mail server works again', async () => {
    useTransport(failing);
    const c = addCase();
    await notifyCaseAssigned(c.id);

    useTransport(transport);
    await retryDueEmails();

    expect(inbox).toHaveLength(1);
    expect(inbox[0]!.subject).toBe(`Case #${c.id} assigned to you: ${c.title}`);
    expect(outbox.rows[0]).toMatchObject({ attempts: 2, status: 'sent' });
    // Nothing is sent twice.
    await retryDueEmails();
    expect(inbox).toHaveLength(1);
  });

  it('keeps the reply address on a customer email that is retried', async () => {
    process.env.INBOUND_ADDRESS = 'support@example.com';
    useTransport(failing);
    await notifyAgentReply(addCase().id);

    useTransport(transport);
    await retryDueEmails();
    expect(inbox[0]!.replyTo).toMatch(/^support\+case-/);
  });

  it('gives up after 5 tries', async () => {
    useTransport(failing);
    await notifyCaseAssigned(addCase().id);
    for (let i = 0; i < 10; i++) await retryDueEmails();

    expect(outbox.rows[0]).toMatchObject({ attempts: MAX_ATTEMPTS, status: 'failed' });
    expect(MAX_ATTEMPTS).toBe(5);
  });

  it('does not retry while sending is turned off', async () => {
    useTransport(failing);
    await notifyCaseAssigned(addCase().id);

    useTransport(null);
    await retryDueEmails();
    expect(outbox.rows[0]).toMatchObject({ attempts: 1, status: 'waiting' });
  });
});
