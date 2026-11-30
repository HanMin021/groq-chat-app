import sql from 'mssql';
import { getPool } from './db.js';

// ---------- Thumbs up / down on an assistant answer ----------

// Saves (1 or -1) or clears (null) the customer's verdict on one assistant
// answer. Returns false if the message is not an assistant answer in one of
// this user's own chats.
export async function setMessageFeedback(
  messageId: number,
  userId: number,
  rating: 1 | -1 | null
): Promise<boolean> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('messageId', sql.Int, messageId)
    .input('userId', sql.Int, userId)
    .input('rating', sql.SmallInt, rating)
    .query(
      `IF NOT EXISTS (
         SELECT 1 FROM messages m
         JOIN conversations c ON c.id = m.conversation_id
         WHERE m.id = @messageId AND c.user_id = @userId
           AND c.deleted_at IS NULL AND m.role = 'assistant'
       )
         SELECT 0 AS ok;
       ELSE
       BEGIN
         IF @rating IS NULL
           DELETE FROM message_feedback WHERE message_id = @messageId;
         ELSE IF EXISTS (SELECT 1 FROM message_feedback WHERE message_id = @messageId)
           UPDATE message_feedback
           SET rating = @rating, created_at = SYSUTCDATETIME()
           WHERE message_id = @messageId;
         ELSE
           INSERT INTO message_feedback (message_id, rating) VALUES (@messageId, @rating);
         SELECT 1 AS ok;
       END`
    );
  return result.recordset[0]?.ok === 1;
}

// ---------- Customer rating of a resolved case ----------

export type RateCaseResult = 'ok' | 'not_found' | 'not_finished' | 'already_rated';

// A customer can rate their own case once, after it is resolved or closed.
export async function rateCase(
  caseId: number,
  userId: number,
  rating: number,
  comment: string | undefined
): Promise<RateCaseResult> {
  const pool = await getPool();
  const found = await pool
    .request()
    .input('id', sql.Int, caseId)
    .input('userId', sql.Int, userId)
    .query('SELECT status, rating FROM cases WHERE id = @id AND user_id = @userId');
  const row = found.recordset[0];
  if (!row) return 'not_found';
  if (row.status !== 'resolved' && row.status !== 'closed') return 'not_finished';
  if (row.rating !== null) return 'already_rated';

  await pool
    .request()
    .input('id', sql.Int, caseId)
    .input('rating', sql.TinyInt, rating)
    .input('comment', sql.NVarChar(1000), comment?.trim() || null)
    .query(
      `UPDATE cases
       SET rating = @rating, rating_comment = @comment, rated_at = SYSUTCDATETIME()
       WHERE id = @id AND rating IS NULL`
    );
  return 'ok';
}

// ---------- Knowledge gaps: questions the knowledge base could not answer ----------

export async function recordKnowledgeGap(
  conversationId: number,
  question: string,
  searchQuery: string
): Promise<void> {
  const pool = await getPool();
  await pool
    .request()
    .input('conversationId', sql.Int, conversationId)
    .input('question', sql.NVarChar(1000), question.trim().slice(0, 1000))
    .input('query', sql.NVarChar(500), searchQuery.trim().slice(0, 500))
    .query(
      `INSERT INTO knowledge_gaps (conversation_id, question, search_query)
       VALUES (@conversationId, @question, @query)`
    );
}

// Open gaps, newest first. Customer emails are not included.
export async function listOpenKnowledgeGaps() {
  const pool = await getPool();
  const result = await pool
    .request()
    .query(
      `SELECT TOP (200) id, question, search_query, created_at
       FROM knowledge_gaps
       WHERE resolved_at IS NULL
       ORDER BY id DESC`
    );
  return result.recordset;
}

// Marks a gap as dealt with (an article was written, or it is not worth one).
// Returns false if there is no open gap with that id.
export async function resolveKnowledgeGap(id: number): Promise<boolean> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('id', sql.Int, id)
    .query(
      `UPDATE knowledge_gaps SET resolved_at = SYSUTCDATETIME()
       WHERE id = @id AND resolved_at IS NULL`
    );
  return (result.rowsAffected[0] ?? 0) > 0;
}
