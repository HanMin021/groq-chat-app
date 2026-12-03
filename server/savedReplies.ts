import sql from 'mssql';
import { getPool } from './db.js';

// Saved replies: ready-made answers that any agent can insert into a reply
// and edit before sending. Shared by all agents.

export type SavedReply = {
  id: number;
  title: string;
  body: string;
  created_by_email: string;
  created_at: Date;
};

export async function listSavedReplies(): Promise<SavedReply[]> {
  const pool = await getPool();
  const result = await pool.request().query(
    `SELECT r.id, r.title, r.body, r.created_at, u.email AS created_by_email
     FROM saved_replies r
     JOIN users u ON u.id = r.created_by
     ORDER BY r.title, r.id`
  );
  return result.recordset;
}

export async function addSavedReply(
  title: string,
  body: string,
  createdBy: number
): Promise<void> {
  const pool = await getPool();
  await pool
    .request()
    .input('title', sql.NVarChar(100), title)
    .input('body', sql.NVarChar(2000), body)
    .input('createdBy', sql.Int, createdBy)
    .query(
      `INSERT INTO saved_replies (title, body, created_by)
       VALUES (@title, @body, @createdBy)`
    );
}

// Returns false if there is no such saved reply.
export async function updateSavedReply(
  id: number,
  title: string,
  body: string
): Promise<boolean> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('id', sql.Int, id)
    .input('title', sql.NVarChar(100), title)
    .input('body', sql.NVarChar(2000), body)
    .query('UPDATE saved_replies SET title = @title, body = @body WHERE id = @id');
  return (result.rowsAffected[0] ?? 0) > 0;
}

// Returns false if there is no such saved reply.
export async function deleteSavedReply(id: number): Promise<boolean> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('id', sql.Int, id)
    .query('DELETE FROM saved_replies WHERE id = @id');
  return (result.rowsAffected[0] ?? 0) > 0;
}

// SQL Server error 208 "Invalid object name": database/schema.sql has not
// been run since saved replies were added.
export function isMissingTable(err: unknown): boolean {
  return (err as { number?: number } | null)?.number === 208;
}

export const MISSING_TABLE_MESSAGE =
  'Saved replies need a database update: run database/schema.sql once.';
