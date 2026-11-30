import sql from 'mssql';
import { getPool } from './db.js';

export type ChatMessage = { role: 'user' | 'assistant'; content: string };

export async function createConversation(
  userId: number,
  title: string
): Promise<number> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('userId', sql.Int, userId)
    .input('title', sql.NVarChar(200), title)
    .query(
      'INSERT INTO conversations (user_id, title) OUTPUT INSERTED.id VALUES (@userId, @title)'
    );
  return result.recordset[0].id;
}

// Makes sure a user can only open their own conversations.
export async function conversationBelongsToUser(
  conversationId: number,
  userId: number
): Promise<boolean> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('id', sql.Int, conversationId)
    .input('userId', sql.Int, userId)
    .query(
      'SELECT 1 AS found FROM conversations WHERE id = @id AND user_id = @userId AND deleted_at IS NULL'
    );
  return result.recordset.length > 0;
}

// A message as shown on the chat screen, with the customer's thumbs up (1)
// or down (-1) on assistant answers.
export type StoredMessage = ChatMessage & { id: number; feedback: 1 | -1 | null };

export async function getMessages(conversationId: number): Promise<StoredMessage[]> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('id', sql.Int, conversationId)
    .query(
      `SELECT m.id, m.role, m.content, f.rating AS feedback
       FROM messages m
       LEFT JOIN message_feedback f ON f.message_id = m.id
       WHERE m.conversation_id = @id
       ORDER BY m.id`
    );
  return result.recordset;
}

// How much of a chat is sent to the AI with each new message. Longer chats
// would get slower and more expensive every turn, and could fail.
export const HISTORY_MAX_MESSAGES = 20;
export const HISTORY_MAX_CHARS = 16000;

// The newest messages of a conversation, oldest first, at most `limit` of them.
// (The full chat is still loaded with getMessages for the screen.)
export async function getRecentMessages(
  conversationId: number,
  limit = HISTORY_MAX_MESSAGES
): Promise<ChatMessage[]> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('id', sql.Int, conversationId)
    .input('limit', sql.Int, limit)
    .query(
      `SELECT role, content FROM (
         SELECT TOP (@limit) id, role, content
         FROM messages WHERE conversation_id = @id ORDER BY id DESC
       ) recent
       ORDER BY id`
    );
  return result.recordset;
}

// Keeps the newest messages that fit in maxChars, and makes sure the kept part
// starts with a customer message (the AI expects that). `trimmed` says whether
// anything older was left out.
export function trimHistory(
  messages: ChatMessage[],
  maxChars = HISTORY_MAX_CHARS
): { messages: ChatMessage[]; trimmed: boolean } {
  let start = messages.length;
  let total = 0;
  while (start > 0) {
    const size = messages[start - 1]?.content.length ?? 0;
    if (total + size > maxChars) break;
    total += size;
    start--;
  }
  while (start < messages.length && messages[start]?.role !== 'user') start++;
  return { messages: messages.slice(start), trimmed: start > 0 };
}

export async function addMessage(
  conversationId: number,
  role: 'user' | 'assistant',
  content: string
): Promise<number> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('conversationId', sql.Int, conversationId)
    .input('role', sql.NVarChar(20), role)
    .input('content', sql.NVarChar(sql.MAX), content)
    .query(
      `INSERT INTO messages (conversation_id, role, content)
       OUTPUT INSERTED.id
       VALUES (@conversationId, @role, @content)`
    );
  return result.recordset[0].id;
}


export async function listConversations(userId: number) {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('userId', sql.Int, userId)
    .query(
      'SELECT id, title, created_at FROM conversations WHERE user_id = @userId AND deleted_at IS NULL ORDER BY id DESC'
    );
  return result.recordset;
}

// Hides a conversation from its owner. The data is kept (agents may need it for a case).
export async function deleteConversation(
  conversationId: number,
  userId: number
): Promise<void> {
  const pool = await getPool();
  await pool
    .request()
    .input('id', sql.Int, conversationId)
    .input('userId', sql.Int, userId)
    .query(
      'UPDATE conversations SET deleted_at = SYSUTCDATETIME() WHERE id = @id AND user_id = @userId AND deleted_at IS NULL'
    );
}
// Renames one of the user's own chats. Returns false if it is not theirs.
export async function renameConversation(
  conversationId: number,
  userId: number,
  title: string
): Promise<boolean> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('id', sql.Int, conversationId)
    .input('userId', sql.Int, userId)
    .input('title', sql.NVarChar(200), title)
    .query(
      `UPDATE conversations SET title = @title
       WHERE id = @id AND user_id = @userId AND deleted_at IS NULL`
    );
  return (result.rowsAffected[0] ?? 0) > 0;
}
