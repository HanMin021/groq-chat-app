// Emails that failed to send wait in the email_outbox table and are tried
// again later, with longer and longer waits. Because they are kept in the
// database, a server restart does not lose them.

import sql from 'mssql';
import { getPool } from './db.js';

export type OutboxEmail = {
  to: string;
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
};

// The wait after each failed attempt: 1st failure → 1 minute, 2nd → 5,
// then 15, then 60. After the 5th failed attempt the email is given up.
export const RETRY_WAITS_MS = [1, 5, 15, 60].map((m) => m * 60 * 1000);
export const MAX_ATTEMPTS = RETRY_WAITS_MS.length + 1;

// How long to wait after this many failed attempts; null = give up.
export function retryWait(attempts: number): number | null {
  return attempts >= MAX_ATTEMPTS ? null : RETRY_WAITS_MS[attempts - 1]!;
}

// Short, single-line error text for the table.
export function errorText(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return text.replace(/\s+/g, ' ').slice(0, 1000);
}

// Saves an email that just failed for the first time.
export async function queueRetry(email: OutboxEmail, err: unknown): Promise<void> {
  const pool = await getPool();
  await pool
    .request()
    .input('to', sql.NVarChar(255), email.to)
    .input('subject', sql.NVarChar(400), email.subject)
    .input('text', sql.NVarChar(sql.MAX), email.text)
    .input('html', sql.NVarChar(sql.MAX), email.html)
    .input('replyTo', sql.NVarChar(255), email.replyTo ?? null)
    .input('waitMs', sql.Int, retryWait(1))
    .input('error', sql.NVarChar(1000), errorText(err))
    .query(
      `INSERT INTO email_outbox
         (to_address, subject, text_body, html_body, reply_to, next_attempt_at, last_error)
       VALUES (@to, @subject, @text, @html, @replyTo,
               DATEADD(millisecond, @waitMs, SYSUTCDATETIME()), @error)`
    );
}

export type DueEmail = OutboxEmail & { id: number; attempts: number };

// Takes the emails that are due. Their next attempt is pushed 10 minutes
// ahead straight away, so a slow run is never picked up twice.
export async function takeDueEmails(limit = 20): Promise<DueEmail[]> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('limit', sql.Int, limit)
    .query(
      `UPDATE email_outbox
       SET next_attempt_at = DATEADD(minute, 10, SYSUTCDATETIME())
       OUTPUT INSERTED.id, INSERTED.to_address, INSERTED.subject, INSERTED.text_body,
              INSERTED.html_body, INSERTED.reply_to, INSERTED.attempts
       WHERE id IN (SELECT TOP (@limit) id FROM email_outbox
                    WHERE status = 'waiting' AND next_attempt_at <= SYSUTCDATETIME()
                    ORDER BY next_attempt_at)`
    );
  return result.recordset.map(
    (r: {
      id: number;
      to_address: string;
      subject: string;
      text_body: string;
      html_body: string;
      reply_to: string | null;
      attempts: number;
    }) => ({
      id: r.id,
      to: r.to_address,
      subject: r.subject,
      text: r.text_body,
      html: r.html_body,
      replyTo: r.reply_to ?? undefined,
      attempts: r.attempts,
    })
  );
}

export async function markSent(id: number): Promise<void> {
  const pool = await getPool();
  await pool
    .request()
    .input('id', sql.Int, id)
    .query(
      `UPDATE email_outbox
       SET status = 'sent', sent_at = SYSUTCDATETIME(), attempts = attempts + 1
       WHERE id = @id`
    );
}

// Records another failed attempt: schedules the next one, or gives up.
// Returns true if it gave up.
export async function markFailed(id: number, attempts: number, err: unknown): Promise<boolean> {
  const done = attempts + 1;
  const wait = retryWait(done);
  const pool = await getPool();
  await pool
    .request()
    .input('id', sql.Int, id)
    .input('attempts', sql.Int, done)
    .input('status', sql.NVarChar(20), wait === null ? 'failed' : 'waiting')
    .input('waitMs', sql.Int, wait ?? 0)
    .input('error', sql.NVarChar(1000), errorText(err))
    .query(
      `UPDATE email_outbox
       SET attempts = @attempts, status = @status, last_error = @error,
           next_attempt_at = DATEADD(millisecond, @waitMs, SYSUTCDATETIME())
       WHERE id = @id`
    );
  return wait === null;
}
