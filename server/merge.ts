import sql from 'mssql';
import { getPool } from './db.js';
import { looksLikeDuplicate } from './cases.js';

// Merging duplicate cases. When a customer opened two cases about the same
// problem, an agent merges the duplicate into the main case:
//   - its messages (with their files) and internal notes move to the main case,
//   - its description is kept as an internal note on the main case,
//   - it is closed and remembers which case it was merged into, so emails
//     answering it go to the main case.
// A merge cannot be undone.

export type MergeCase = {
  id: number;
  user_id: number;
  status: string;
  merged_into: number | null;
};

// Why these two cases cannot be merged, or null when they can.
export function mergeProblem(source: MergeCase | null, target: MergeCase | null): string | null {
  if (!source) return 'Case not found';
  if (!target) return 'There is no case with that number.';
  if (source.id === target.id) return 'A case cannot be merged into itself.';
  if (source.merged_into !== null) {
    return `This case was already merged into case #${source.merged_into}.`;
  }
  if (target.merged_into !== null) {
    return `Case #${target.id} was itself merged into case #${target.merged_into}. Merge into that case instead.`;
  }
  if (source.user_id !== target.user_id) {
    return 'Only cases from the same customer can be merged.';
  }
  return null;
}

// The note kept on the main case, so the duplicate's description is not lost.
export function mergeNote(source: { id: number; title: string; description: string }): string {
  return `Merged from case #${source.id}: ${source.title}\n\nIts description:\n${source.description}`.slice(
    0,
    5000
  );
}

export type MergeCandidate = {
  id: number;
  title: string;
  status: string;
  created_at: Date;
  // Its title and description look like the same problem.
  likely_duplicate: boolean;
};

// The cases a case could be merged into: the same customer's other cases
// that were not merged themselves. Likely duplicates first, then newest.
export function rankCandidates(
  current: { id: number; title: string; description: string },
  others: (Omit<MergeCandidate, 'likely_duplicate'> & { description: string })[]
): MergeCandidate[] {
  const text = `${current.title} ${current.description}`;
  return others
    .filter((o) => o.id !== current.id)
    .map(({ description, ...o }) => ({
      ...o,
      likely_duplicate: looksLikeDuplicate(text, `${o.title} ${description}`),
    }))
    .sort(
      (a, b) =>
        Number(b.likely_duplicate) - Number(a.likely_duplicate) ||
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
}

async function loadMergeCase(caseId: number) {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('id', sql.Int, caseId)
    .query(
      'SELECT id, user_id, status, merged_into, title, description FROM cases WHERE id = @id'
    );
  return (result.recordset[0] as
    | (MergeCase & { title: string; description: string })
    | undefined) ?? null;
}

export async function listMergeCandidates(caseId: number): Promise<MergeCandidate[] | null> {
  const current = await loadMergeCase(caseId);
  if (!current) return null;
  const pool = await getPool();
  const result = await pool
    .request()
    .input('userId', sql.Int, current.user_id)
    .input('id', sql.Int, caseId)
    .query(
      `SELECT TOP 50 id, title, description, status, created_at FROM cases
       WHERE user_id = @userId AND id <> @id AND merged_into IS NULL
       ORDER BY id DESC`
    );
  return rankCandidates(current, result.recordset);
}

export type MergeResult =
  | { ok: true; movedMessages: number; movedNotes: number }
  | { ok: false; error: string; status: 400 | 404 | 409 };

// Moves everything from the duplicate (sourceId) into the main case
// (targetId), in one transaction: either all of it happens or none of it.
export async function mergeCases(
  sourceId: number,
  targetId: number,
  agentId: number
): Promise<MergeResult> {
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    // Lock both cases so two agents cannot merge them at the same time.
    const locked = await new sql.Request(tx)
      .input('source', sql.Int, sourceId)
      .input('target', sql.Int, targetId)
      .query(
        `SELECT id, user_id, status, merged_into, title, description
         FROM cases WITH (UPDLOCK, HOLDLOCK)
         WHERE id IN (@source, @target)`
      );
    const rows = locked.recordset as (MergeCase & { title: string; description: string })[];
    const source = rows.find((r) => r.id === sourceId) ?? null;
    const target = rows.find((r) => r.id === targetId) ?? null;
    const problem = mergeProblem(source, target);
    if (problem) {
      await tx.rollback();
      return { ok: false, error: problem, status: !source ? 404 : target ? 409 : 400 };
    }

    const moved = await new sql.Request(tx)
      .input('source', sql.Int, sourceId)
      .input('target', sql.Int, targetId)
      .input('agent', sql.Int, agentId)
      .input('note', sql.NVarChar(sql.MAX), mergeNote(source!))
      .query(
        `UPDATE case_attachments SET case_id = @target WHERE case_id = @source;
         UPDATE case_messages SET case_id = @target WHERE case_id = @source;
         DECLARE @messages INT = @@ROWCOUNT;
         UPDATE case_notes SET case_id = @target WHERE case_id = @source;
         DECLARE @notes INT = @@ROWCOUNT;
         INSERT INTO case_notes (case_id, author_id, note) VALUES (@target, @agent, @note);
         UPDATE cases
         SET status = 'closed', merged_into = @target, updated_at = SYSUTCDATETIME()
         WHERE id = @source;
         -- Cases merged into the duplicate earlier now point at the main case.
         UPDATE cases SET merged_into = @target WHERE merged_into = @source;
         UPDATE cases SET updated_at = SYSUTCDATETIME() WHERE id = @target;
         INSERT INTO case_events (case_id, actor_id, kind, detail)
         VALUES (@source, @agent, 'merged_into', CAST(@target AS NVARCHAR(20))),
                (@target, @agent, 'merged_in', LEFT(CONCAT(@source, ':', (SELECT title FROM cases WHERE id = @source)), 400));
         SELECT @messages AS messages, @notes AS notes;`
      );
    await tx.commit();
    const r = moved.recordset[0] ?? { messages: 0, notes: 0 };
    return { ok: true, movedMessages: r.messages, movedNotes: r.notes };
  } catch (err) {
    try {
      await tx.rollback();
    } catch {
      // Already rolled back by the server.
    }
    throw err;
  }
}

// The case to use instead of a merged one (follows the merge), or the same id.
export async function resolveMergedCase(caseId: number): Promise<number> {
  let id = caseId;
  const pool = await getPool();
  // A merge always points at a case that is not merged, but stay safe.
  for (let i = 0; i < 5; i++) {
    const result = await pool
      .request()
      .input('id', sql.Int, id)
      .query('SELECT merged_into FROM cases WHERE id = @id');
    const next = result.recordset[0]?.merged_into as number | null | undefined;
    if (next == null) return id;
    id = next;
  }
  return id;
}
