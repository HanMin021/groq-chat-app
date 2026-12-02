// Reply-by-email addresses. Each customer email gets a reply address made of
// the support mailbox plus the case number and a short secret code, e.g.
//   support+case-12-3f9a1c0b7e2d@example.com
// Mail sent to any "+something" address arrives in the support mailbox (Gmail
// and most providers work this way). The code proves the address came from
// one of our emails, so nobody can post to a case by guessing its number.

import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

// The mailbox replies go to (INBOUND_ADDRESS). Empty = replying by email is off.
export function inboundAddress(): string {
  return process.env.INBOUND_ADDRESS?.trim().toLowerCase() ?? '';
}

function secret(): string {
  const value = process.env.INBOUND_SECRET?.trim() || process.env.JWT_SECRET;
  if (!value) throw new Error('JWT_SECRET is not set');
  // Derived from the login secret, so the two are never the same key.
  return `case-reply:${value}`;
}

function code(caseId: number): string {
  return createHmac('sha256', secret()).update(String(caseId)).digest('hex').slice(0, 12);
}

// The reply address for a case, or undefined when replying by email is off.
export function caseReplyAddress(caseId: number, mailbox = inboundAddress()): string | undefined {
  const at = mailbox.lastIndexOf('@');
  if (at <= 0) return undefined;
  const local = mailbox.slice(0, at).split('+')[0];
  return `${local}+case-${caseId}-${code(caseId)}${mailbox.slice(at)}`;
}

// The case number in a reply address, or null if the address is not one of
// ours or its code is wrong.
export function caseFromReplyAddress(address: string): number | null {
  const match = /\+case-(\d{1,9})-([0-9a-f]{12})@/i.exec(address.trim());
  if (!match) return null;
  const caseId = Number(match[1]);
  const given = Buffer.from(match[2]!.toLowerCase());
  const expected = Buffer.from(code(caseId));
  return timingSafeEqual(given, expected) ? caseId : null;
}

// A Message-ID for a customer email about this case, carrying the same code:
// <case-12-3f9a1c0b7e2d.<random>@example.com>. Replies quote it in their
// In-Reply-To and References headers.
export function caseMessageId(caseId: number, mailbox = inboundAddress()): string {
  const domain = mailbox.slice(mailbox.lastIndexOf('@') + 1) || 'localhost';
  return `<case-${caseId}-${code(caseId)}.${randomUUID()}@${domain}>`;
}

// The case number in an In-Reply-To or References value, or null if it does
// not quote one of our emails or its code is wrong.
export function caseFromReference(reference: string): number | null {
  for (const match of reference.matchAll(/<case-(\d{1,9})-([0-9a-f]{12})\./gi)) {
    const caseId = Number(match[1]);
    const given = Buffer.from(match[2]!.toLowerCase());
    if (timingSafeEqual(given, Buffer.from(code(caseId)))) return caseId;
  }
  return null;
}

// Two addresses reach the same mailbox: same address, ignoring letter case
// and any "+tag" (name+tag@example.com is delivered to name@example.com).
export function sameMailbox(a: string, b: string): boolean {
  const base = (address: string) => {
    const lower = address.trim().toLowerCase();
    const at = lower.lastIndexOf('@');
    if (at <= 0) return lower;
    return `${lower.slice(0, at).split('+')[0]}${lower.slice(at)}`;
  };
  return base(a) === base(b);
}

// The customer's new text from a reply: drops the quoted old email that
// email programs add below (or after) the reply.
export function newReplyText(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    // Gmail / Apple Mail: "On Wed, 2 Dec 2026 at 10:00, Support <x@y> wrote:"
    // (Gmail sometimes wraps it over two lines.)
    if (
      /^On\b/i.test(line) &&
      (/wrote:$/i.test(line) || /wrote:$/i.test(lines[i + 1]?.trim() ?? ''))
    ) {
      break;
    }
    // Outlook: "-----Original Message-----" or a "From: ..." header block.
    if (/^-{2,}\s*Original Message\s*-{2,}$/i.test(line)) break;
    if (/^From:\s/i.test(line) && kept.some((l) => l.trim() !== '')) break;
    if (/^_{10,}$/.test(line)) break;
    // Any remaining quoted line.
    if (line.startsWith('>')) continue;
    kept.push(lines[i]!);
  }
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
