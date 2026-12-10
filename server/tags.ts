import sql from 'mssql';
import { getPool } from './db.js';
import { MAX_TAG_LENGTH, MAX_TAGS_PER_CASE } from './validation.js';

// Case tags: short labels agents put on cases ("vip", "outage", "follow-up")
// to group and filter them. Agents only; customers never see them.

// Tags come from a later schema.sql. Until it has been run, cases simply
// have no tags (instead of the dashboard failing).
let tagsTable = false;
let warned = false;
export async function hasTagsTable(): Promise<boolean> {
  if (tagsTable) return true;
  const pool = await getPool();
  const result = await pool
    .request()
    .query("SELECT OBJECT_ID(N'dbo.case_tags') AS id");
  tagsTable = result.recordset[0]?.id != null;
  if (!tagsTable && !warned) {
    warned = true;
    console.warn('[tags] Run database/schema.sql to use case tags.');
  }
  return tagsTable;
}

export class TagsNotReadyError extends Error {
  constructor() {
    super('Case tags need the latest database/schema.sql. Please ask an admin to run it.');
  }
}

export async function getCaseTags(caseId: number): Promise<string[]> {
  if (!(await hasTagsTable())) return [];
  const pool = await getPool();
  const result = await pool
    .request()
    .input('caseId', sql.Int, caseId)
    .query('SELECT tag FROM case_tags WHERE case_id = @caseId ORDER BY tag');
  return result.recordset.map((r: { tag: string }) => r.tag);
}

// Replaces a case's tags. Returns the tags before and after, or null if the
// case does not exist.
export async function setCaseTags(
  caseId: number,
  tags: string[]
): Promise<{ before: string[]; after: string[] } | null> {
  if (!(await hasTagsTable())) throw new TagsNotReadyError();
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const found = await new sql.Request(tx)
      .input('caseId', sql.Int, caseId)
      .query(
        `SELECT id FROM cases WITH (UPDLOCK) WHERE id = @caseId;
         SELECT tag FROM case_tags WHERE case_id = @caseId ORDER BY tag;`
      );
    const recordsets = found.recordsets as { id?: number; tag?: string }[][];
    if (!recordsets[0]?.[0]) {
      await tx.rollback();
      return null;
    }
    const before = (recordsets[1] ?? []).map((r) => r.tag as string);
    await new sql.Request(tx)
      .input('caseId', sql.Int, caseId)
      .query('DELETE FROM case_tags WHERE case_id = @caseId');
    for (const tag of tags) {
      await new sql.Request(tx)
        .input('caseId', sql.Int, caseId)
        .input('tag', sql.NVarChar(MAX_TAG_LENGTH), tag)
        .query('INSERT INTO case_tags (case_id, tag) VALUES (@caseId, @tag)');
    }
    await tx.commit();
    return { before, after: [...tags].sort() };
  } catch (err) {
    await tx.rollback();
    throw err;
  }
}

// Adds one tag to a case (bulk actions). Returns the tags before and after,
// or null if the case does not exist. A case that already has the most tags
// allowed is left as it is.
export async function addCaseTag(
  caseId: number,
  tag: string
): Promise<{ before: string[]; after: string[] } | { full: true } | null> {
  const before = await getCaseTags(caseId);
  if (before.includes(tag)) {
    // Nothing to add, but the case must exist.
    return (await caseExists(caseId)) ? { before, after: before } : null;
  }
  if (before.length >= MAX_TAGS_PER_CASE) return { full: true };
  return setCaseTags(caseId, [...before, tag]);
}

async function caseExists(caseId: number): Promise<boolean> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('id', sql.Int, caseId)
    .query('SELECT 1 AS ok FROM cases WHERE id = @id');
  return result.recordset.length > 0;
}

// Every tag in use, with how many cases have it, most used first.
export async function listTagsInUse(): Promise<{ tag: string; count: number }[]> {
  if (!(await hasTagsTable())) return [];
  const pool = await getPool();
  const result = await pool.request().query(
    `SELECT tag, COUNT(*) AS count FROM case_tags
     GROUP BY tag ORDER BY COUNT(*) DESC, tag`
  );
  return result.recordset;
}

// For the history: the new list of tags as one line ("" = no tags).
export function tagsEventDetail(after: string[]): string {
  return after.join(',');
}
