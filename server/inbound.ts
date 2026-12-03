// Customers reply by email. index.ts calls checkInbox every minute.
//
// It reads the support mailbox over IMAP (for Gmail: the same app password
// as for sending), finds replies sent to a case's reply address (see
// replyAddress.ts), and adds the customer's text to that case as if they had
// typed it on My cases. A reply is only added when:
//   - the reply address has the right secret code for the case,
//   - it comes from the customer who owns the case,
//   - the case is not closed, and
//   - it is not an automatic reply (out-of-office and the like).
// Every reply that was handled is recorded in inbound_emails, so none is
// added twice.

import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import sql from 'mssql';
import { addCaseMessage } from './caseMessages.js';
import { MAX_FILES_PER_MESSAGE, checkFile, saveSentAttachments } from './attachments.js';
import { translateCustomerMessage } from './translate.js';
import { announceCaseChange } from './live.js';
import { getPool } from './db.js';
import { notifyCustomerReply } from './notify.js';
import {
  caseFromReference,
  caseFromReplyAddress,
  inboundAddress,
  newReplyText,
  sameMailbox,
} from './replyAddress.js';

export const MAX_REPLY_LENGTH = 2000; // the same limit as messages typed in the app

export type InboundEmail = {
  messageId: string;
  from: string;
  recipients: string[];
  // The In-Reply-To and References values: the emails this one answers.
  references: string[];
  text: string;
  autoSubmitted: boolean;
  // Files attached to the email. Inline pictures (such as logos in an email
  // signature) are marked inline and left out.
  attachments?: InboundFile[];
};

export type InboundFile = { fileName: string; data: Buffer; inline: boolean };

export type AcceptedFile = { fileName: string; contentType: string; data: Buffer };

// The attached files that may be added to the case: allowed kinds and sizes
// only, at most MAX_FILES_PER_MESSAGE. Others are skipped (and logged).
export function acceptedFiles(files: InboundFile[] = []): AcceptedFile[] {
  const accepted: AcceptedFile[] = [];
  for (const f of files) {
    if (f.inline) continue;
    const check = checkFile(f.fileName, f.data);
    if (!check.ok) {
      console.log(`[inbound] Skipped an attached file (${f.fileName}): ${check.error}`);
      continue;
    }
    if (accepted.length >= MAX_FILES_PER_MESSAGE) break;
    accepted.push({ fileName: check.fileName, contentType: check.contentType, data: f.data });
  }
  return accepted;
}

const REPLY_ADDRESS = /\+case-/i;
const CASE_REFERENCE = /<case-\d/i;

export type InboundResult =
  | 'added'
  | 'not-a-reply'
  | 'already-handled'
  | 'bad-code'
  | 'no-case'
  | 'wrong-sender'
  | 'case-closed'
  | 'automatic'
  | 'empty';

export type InboundDeps = {
  alreadyHandled: (messageId: string) => Promise<boolean>;
  record: (messageId: string, caseId: number | null, result: InboundResult) => Promise<void>;
  getCase: (
    caseId: number
  ) => Promise<{
    customerId: number;
    customerEmail: string;
    status: string;
    // Set when this case was merged into another one.
    mergedInto?: number | null;
  } | null>;
  addMessage: (
    caseId: number,
    customerId: number,
    body: string,
    files: AcceptedFile[]
  ) => Promise<void>;
  notifyAgent: (caseId: number) => void;
};

// Decides what to do with one email and does it.
export async function handleInboundEmail(
  mail: InboundEmail,
  deps: InboundDeps = dbDeps
): Promise<InboundResult> {
  // Only mail sent to a "+case-" address, or answering one of our case
  // emails, is ours to look at. (Gmail sends a reply to an email that came
  // from your own address back to its recipient, not to the reply address;
  // the In-Reply-To header still points at our email.)
  const replyAddresses = mail.recipients.filter((a) => REPLY_ADDRESS.test(a));
  const caseReferences = mail.references.filter((r) => CASE_REFERENCE.test(r));
  if (replyAddresses.length === 0 && caseReferences.length === 0) return 'not-a-reply';
  if (await deps.alreadyHandled(mail.messageId)) return 'already-handled';

  const finish = async (caseId: number | null, result: InboundResult) => {
    await deps.record(mail.messageId, caseId, result);
    if (result !== 'added') {
      console.log(`[inbound] Skipped an email${caseId ? ` for case #${caseId}` : ''}: ${result}`);
    }
    return result;
  };

  let caseId =
    [
      ...replyAddresses.map(caseFromReplyAddress),
      ...caseReferences.map(caseFromReference),
    ].find((id) => id !== null) ?? null;
  if (caseId === null) return finish(null, 'bad-code');
  if (mail.autoSubmitted) return finish(caseId, 'automatic');

  let c = await deps.getCase(caseId);
  if (!c) return finish(caseId, 'no-case');
  // A reply to a duplicate that was merged goes to the case it was merged into.
  if (c.mergedInto) {
    const main = await deps.getCase(c.mergedInto);
    if (main) {
      caseId = c.mergedInto;
      c = main;
    }
  }
  if (!sameMailbox(mail.from, c.customerEmail)) return finish(caseId, 'wrong-sender');
  if (c.status === 'closed') return finish(caseId, 'case-closed');

  let body = newReplyText(mail.text);
  const files = acceptedFiles(mail.attachments);
  // A reply with only a file (no new text) is still added.
  if (!body && files.length === 0) return finish(caseId, 'empty');
  if (body.length > MAX_REPLY_LENGTH) body = `${body.slice(0, MAX_REPLY_LENGTH - 1)}…`;

  await deps.addMessage(caseId, c.customerId, body, files);
  await deps.record(mail.messageId, caseId, 'added');
  console.log(`[inbound] Added an email reply to case #${caseId}.`);
  deps.notifyAgent(caseId);
  return 'added';
}

// ---------- The database side ----------

const dbDeps: InboundDeps = {
  async alreadyHandled(messageId) {
    const pool = await getPool();
    const result = await pool
      .request()
      .input('id', sql.NVarChar(400), messageId)
      .query('SELECT 1 AS found FROM inbound_emails WHERE message_id = @id');
    return result.recordset.length > 0;
  },
  async record(messageId, caseId, result) {
    const pool = await getPool();
    await pool
      .request()
      .input('id', sql.NVarChar(400), messageId)
      .input('caseId', sql.Int, caseId)
      .input('result', sql.NVarChar(40), result)
      .query(
        `IF NOT EXISTS (SELECT 1 FROM inbound_emails WHERE message_id = @id)
           INSERT INTO inbound_emails (message_id, case_id, result) VALUES (@id, @caseId, @result)`
      );
  },
  async getCase(caseId) {
    const pool = await getPool();
    const result = await pool
      .request()
      .input('id', sql.Int, caseId)
      .query(
        `SELECT c.user_id AS customerId, u.email AS customerEmail, c.status,
                c.merged_into AS mergedInto
         FROM cases c JOIN users u ON u.id = c.user_id
         WHERE c.id = @id`
      );
    return result.recordset[0] ?? null;
  },
  async addMessage(caseId, customerId, body, files) {
    const messageId = await addCaseMessage(caseId, customerId, 'customer', body);
    if (messageId !== null) {
      await saveSentAttachments(caseId, messageId, customerId, files);
      translateCustomerMessage(messageId, caseId, body);
    }
    void announceCaseChange(caseId);
  },
  notifyAgent(caseId) {
    void notifyCustomerReply(caseId);
  },
};

// ---------- Reading the mailbox ----------

// Replying by email is on when INBOUND_ADDRESS and a mailbox login are set.
export function inboundSettings() {
  const user = process.env.IMAP_USER?.trim() || process.env.SMTP_USER?.trim() || '';
  const pass = process.env.IMAP_PASS?.trim() || process.env.SMTP_PASS?.trim() || '';
  const host = process.env.IMAP_HOST?.trim() || 'imap.gmail.com';
  const enabled = Boolean(inboundAddress() && user && pass);
  return { enabled, host, port: Number(process.env.IMAP_PORT) || 993, user, pass };
}

// How far back to look. Replies already handled are skipped, so looking at
// a few days each time is safe and also catches mail that arrived while the
// server was off.
const LOOK_BACK_MS = 3 * 24 * 60 * 60 * 1000;

let running = false;

// Checks the mailbox once for new replies.
export async function checkInbox(): Promise<void> {
  const settings = inboundSettings();
  if (!settings.enabled || running) return;
  running = true;
  const client = new ImapFlow({
    host: settings.host,
    port: settings.port,
    secure: true,
    auth: { user: settings.user, pass: settings.pass },
    logger: false,
  });
  // A dropped connection is reported here; without a listener it would crash
  // the server.
  client.on('error', (err) => console.error('[inbound] Mailbox connection error:', err.message));
  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');
    try {
      const uids = await client.search({ since: new Date(Date.now() - LOOK_BACK_MS) }, { uid: true });
      if (!uids || uids.length === 0) return;

      // First only the envelopes (cheap), to find mail sent to a reply
      // address or answering one of our case emails.
      const candidates: number[] = [];
      for (const msg of await client.fetchAll(uids, { envelope: true }, { uid: true })) {
        const recipients = [...(msg.envelope?.to ?? []), ...(msg.envelope?.cc ?? [])];
        if (
          recipients.some((r) => REPLY_ADDRESS.test(r.address ?? '')) ||
          CASE_REFERENCE.test(msg.envelope?.inReplyTo ?? '')
        ) {
          candidates.push(msg.uid);
        }
      }

      for (const uid of candidates) {
        const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
        if (!msg || !msg.source) continue;
        const parsed = await simpleParser(msg.source);
        const addresses = (field: typeof parsed.to) =>
          (Array.isArray(field) ? field : field ? [field] : []).flatMap((a) =>
            a.value.map((v) => v.address ?? '')
          );
        const deliveredTo = parsed.headers.get('delivered-to');
        await handleInboundEmail({
          messageId: parsed.messageId ?? `uid-${uid}`,
          from: parsed.from?.value[0]?.address ?? '',
          recipients: [
            ...addresses(parsed.to),
            ...addresses(parsed.cc),
            ...(typeof deliveredTo === 'string' ? [deliveredTo] : []),
          ],
          references: [
            ...(parsed.inReplyTo ? [parsed.inReplyTo] : []),
            ...(Array.isArray(parsed.references)
              ? parsed.references
              : parsed.references
                ? [parsed.references]
                : []),
          ],
          text: parsed.text ?? '',
          attachments: parsed.attachments.map((a) => ({
            fileName: a.filename ?? '',
            data: a.content,
            // Pictures embedded in the email body (signature logos...).
            // Phones often mark real photo attachments "inline" too, so
            // only pictures the email itself refers to are left out.
            inline: a.related === true,
          })),
          autoSubmitted: /^auto-/i.test(String(parsed.headers.get('auto-submitted') ?? '')),
        });
      }
    } finally {
      lock.release();
    }
  } catch (err) {
    console.error('[inbound] Could not check the mailbox:', err instanceof Error ? err.message : err);
  } finally {
    running = false;
    await client.logout().catch(() => {});
  }
}
