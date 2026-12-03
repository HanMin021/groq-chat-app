import { createHash, randomBytes } from 'node:crypto';
import sql from 'mssql';
import { getPool } from './db.js';

// "Forgot password": a one-time link sent by email.
// The link carries a long random secret. Only its SHA-256 hash is stored, so
// someone who reads the database cannot use the links. A link works once and
// for 30 minutes; asking for a new one cancels the older ones.

export const RESET_LINK_MINUTES = 30;

export function newResetSecret(): string {
  return randomBytes(32).toString('base64url');
}

export function hashSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

// The address the email links to; the website reads ?reset= from it.
export function resetLink(appUrl: string, secret: string): string {
  return `${appUrl.replace(/\/+$/, '')}/?reset=${encodeURIComponent(secret)}`;
}

// Saves a new link for the user and cancels their older unused ones.
export async function createReset(userId: number, secret: string): Promise<void> {
  const pool = await getPool();
  await pool
    .request()
    .input('userId', sql.Int, userId)
    .input('hash', sql.Char(64), hashSecret(secret))
    .input('minutes', sql.Int, RESET_LINK_MINUTES)
    .query(
      `UPDATE password_resets SET used_at = SYSUTCDATETIME()
       WHERE user_id = @userId AND used_at IS NULL;
       INSERT INTO password_resets (user_id, token_hash, expires_at)
       VALUES (@userId, @hash, DATEADD(minute, @minutes, SYSUTCDATETIME()));`
    );
}

// Uses up a link and sets the new password hash, in one step so a link
// cannot be used twice. Returns the user, or null if the link is wrong,
// already used or too old.
export async function useReset(
  secret: string,
  newPasswordHash: string
): Promise<{ id: number; email: string } | null> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('hash', sql.Char(64), hashSecret(secret))
    .input('passwordHash', sql.NVarChar(255), newPasswordHash)
    .query(
      `DECLARE @used TABLE (user_id INT);
       UPDATE password_resets SET used_at = SYSUTCDATETIME()
       OUTPUT INSERTED.user_id INTO @used
       WHERE token_hash = @hash AND used_at IS NULL AND expires_at > SYSUTCDATETIME();
       UPDATE users SET password_hash = @passwordHash
       WHERE id IN (SELECT user_id FROM @used);
       SELECT u.id, u.email FROM users u WHERE u.id IN (SELECT user_id FROM @used);`
    );
  return result.recordset[0] ?? null;
}

// True when the link can still be used (to show the right page first).
export async function resetIsValid(secret: string): Promise<boolean> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('hash', sql.Char(64), hashSecret(secret))
    .query(
      `SELECT 1 AS ok FROM password_resets
       WHERE token_hash = @hash AND used_at IS NULL AND expires_at > SYSUTCDATETIME()`
    );
  return result.recordset.length > 0;
}

// At most one email per address every 2 minutes, so the form cannot be used
// to flood someone's inbox.
const RESEND_GAP_MS = 2 * 60 * 1000;
const lastSent = new Map<string, number>();

export function mayEmailReset(email: string, now: number, sent = lastSent): boolean {
  const last = sent.get(email);
  if (last !== undefined && now - last < RESEND_GAP_MS) return false;
  sent.set(email, now);
  return true;
}
