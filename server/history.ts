import sql from 'mssql';
import { getPool } from './db.js';

// The history of a case for agents: who changed what, and when.
// Status, assignment, category and rating changes are saved in case_events
// as they happen. Opening the case, messages, notes and files are already
// in their own tables, so they are read from there.

export type CaseEventKind =
  | 'status'
  | 'assigned'
  | 'category'
  | 'rated'
  | 'merged_into'
  | 'merged_in'
  | 'tags';

// Saves one change. Never throws: history must not break the change itself.
export async function logCaseEvent(
  caseId: number,
  actorId: number | null,
  kind: CaseEventKind,
  detail: string | null
): Promise<void> {
  try {
    const pool = await getPool();
    await pool
      .request()
      .input('caseId', sql.Int, caseId)
      .input('actorId', sql.Int, actorId)
      .input('kind', sql.NVarChar(30), kind)
      .input('detail', sql.NVarChar(400), detail?.slice(0, 400) ?? null)
      .query(
        `INSERT INTO case_events (case_id, actor_id, kind, detail)
         VALUES (@caseId, @actorId, @kind, @detail)`
      );
  } catch (err) {
    console.error('[history] Could not save a case event:', err instanceof Error ? err.message : err);
  }
}

export type HistoryItem = {
  kind: 'created' | CaseEventKind | 'message' | 'note';
  at: Date;
  // Who did it: an email, or null when it was automatic.
  actor: string | null;
  actor_role: 'customer' | 'agent' | null;
  detail: string | null;
  // Messages only: how many files were attached.
  files: number;
};

const PREVIEW = 120;

// Everything that happened on a case, oldest first.
export async function getCaseHistory(caseId: number): Promise<HistoryItem[]> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('caseId', sql.Int, caseId)
    .input('preview', sql.Int, PREVIEW)
    .query(
      `SELECT 'created' AS kind, c.created_at AS at, u.email AS actor,
              u.role AS actor_role, c.title AS detail, 0 AS files, 0 AS seq
       FROM cases c JOIN users u ON u.id = c.user_id
       WHERE c.id = @caseId
       UNION ALL
       SELECT e.kind, e.created_at, u.email, u.role, e.detail, 0, e.id
       FROM case_events e LEFT JOIN users u ON u.id = e.actor_id
       WHERE e.case_id = @caseId
       UNION ALL
       SELECT 'message', m.created_at, u.email, m.sender_role,
              LEFT(m.body, @preview),
              (SELECT COUNT(*) FROM case_attachments a WHERE a.message_id = m.id), m.id
       FROM case_messages m JOIN users u ON u.id = m.sender_id
       WHERE m.case_id = @caseId
       UNION ALL
       SELECT 'note', n.created_at, u.email, 'agent', LEFT(n.note, @preview), 0, n.id
       FROM case_notes n JOIN users u ON u.id = n.author_id
       WHERE n.case_id = @caseId
       ORDER BY at, seq`
    );
  return result.recordset.map(({ seq: _seq, ...row }) => row as HistoryItem);
}
