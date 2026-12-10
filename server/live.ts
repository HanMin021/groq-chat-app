import type { Request, Response } from 'express';
import sql from 'mssql';
import { getPool } from './db.js';

// Instant updates: each open screen keeps one connection to GET /live
// (Server-Sent Events). When a case changes, we send that case's number to
// every agent and to the customer who owns it, and their screens reload
// straight away instead of waiting for the next 10-second check.

type Listener = { userId: number; isAgent: boolean; res: Response };

const listeners = new Set<Listener>();

// A comment line every 25 seconds keeps proxies from closing the connection.
const KEEP_ALIVE_MS = 25 * 1000;

// Route handler for GET /live (after requireAuth).
export async function openLiveStream(req: Request, res: Response) {
  const userId = Number(res.locals.userId);
  let isAgent = false;
  try {
    const pool = await getPool();
    const result = await pool
      .request()
      .input('id', sql.Int, userId)
      .query('SELECT role FROM users WHERE id = @id');
    if (!result.recordset[0]) {
      res.status(401).json({ error: 'Invalid or expired token' });
      return;
    }
    isAgent = result.recordset[0].role === 'agent';
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not start live updates' });
    return;
  }

  res.status(200).set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  // Ask the browser to wait 5 seconds before reconnecting.
  res.write('retry: 5000\n: connected\n\n');

  const listener: Listener = { userId, isAgent, res };
  listeners.add(listener);
  const timer = setInterval(() => res.write(': keep-alive\n\n'), KEEP_ALIVE_MS);

  req.on('close', () => {
    clearInterval(timer);
    listeners.delete(listener);
  });
}

// Who should hear about a change: every agent, and the case's customer.
export function liveAudience(
  all: Iterable<{ userId: number; isAgent: boolean }>,
  ownerId: number | null
) {
  return [...all].filter((l) => l.isAgent || l.userId === ownerId);
}

// Who sees "… is typing": the other side of the conversation, and the other
// agents (so two agents don't answer at once). Never the person typing, and
// a customer never sees another customer.
export function typingAudience<L extends { userId: number; isAgent: boolean }>(
  all: Iterable<L>,
  ownerId: number | null,
  typistId: number,
  typistIsAgent: boolean
): L[] {
  return [...all].filter(
    (l) =>
      l.userId !== typistId &&
      (l.isAgent || (typistIsAgent && l.userId === ownerId))
  );
}

function send(to: Iterable<Listener>, event: object) {
  const message = `data: ${JSON.stringify(event)}\n\n`;
  for (const l of to) l.res.write(message);
}

// Tell the open screens that a case changed. Never throws.
export async function announceCaseChange(caseId: number): Promise<void> {
  if (listeners.size === 0) return;
  try {
    const pool = await getPool();
    const result = await pool
      .request()
      .input('id', sql.Int, caseId)
      .query('SELECT user_id FROM cases WHERE id = @id');
    const ownerId: number | null = result.recordset[0]?.user_id ?? null;
    send(liveAudience(listeners, ownerId) as Listener[], { caseId });
  } catch (err) {
    console.error('[live] Could not announce a change:', err);
  }
}

// An internal note was added: agents only, customers never hear of it.
export function announceNotesChange(caseId: number) {
  send(
    [...listeners].filter((l) => l.isAgent),
    { caseId, kind: 'notes' }
  );
}

// Someone is writing a reply. The caller has already looked up the case's
// owner and checked that the typist may see the case.
export function announceTyping(
  caseId: number,
  ownerId: number,
  typistId: number,
  typistIsAgent: boolean
) {
  send(typingAudience(listeners, ownerId, typistId, typistIsAgent), {
    caseId,
    kind: 'typing',
    role: typistIsAgent ? 'agent' : 'customer',
  });
}

// The agents looking at a case changed (someone opened or closed it).
// Agents only: the screens then ask who is there now.
export function announceViewers(caseId: number) {
  send(
    [...listeners].filter((l) => l.isAgent),
    { caseId, kind: 'viewers' }
  );
}

// How many screens are connected (for tests and logs).
export function liveConnectionCount() {
  return listeners.size;
}
