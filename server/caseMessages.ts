import sql from 'mssql';
import { getPool } from './db.js';
import { listCaseAttachments, type AttachmentInfo } from './attachments.js';

export type CaseMessageRow = {
  id: number;
  sender_role: 'customer' | 'agent';
  body: string;
  created_at: Date;
  sender_email: string;
  // The language the message is written in ('Malay'...); null = not checked.
  language: string | null;
  // The English version when the message is not in English. For an agent's
  // translated reply it is what the agent wrote before translating.
  english_body: string | null;
  attachments: AttachmentInfo[];
};

// Who owns a case, and its status. Returns null if the case does not exist.
export async function getCaseOwnerAndStatus(
  caseId: number
): Promise<{ userId: number; status: string } | null> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('id', sql.Int, caseId)
    .query('SELECT user_id, status FROM cases WHERE id = @id');
  const row = result.recordset[0];
  return row ? { userId: row.user_id, status: row.status } : null;
}

// All messages of a case, oldest first, each with its attached files.
export async function listCaseMessages(
  caseId: number
): Promise<CaseMessageRow[]> {
  const pool = await getPool();
  const [result, files] = await Promise.all([
    pool
      .request()
      .input('caseId', sql.Int, caseId)
      .query(
        `SELECT m.id, m.sender_role, m.body, m.created_at, m.language, m.english_body,
                u.email AS sender_email
         FROM case_messages m
         JOIN users u ON u.id = m.sender_id
         WHERE m.case_id = @caseId
         ORDER BY m.id`
      ),
    listCaseAttachments(caseId),
  ]);
  return result.recordset.map((m) => ({
    ...m,
    attachments: files
      .filter((f) => f.message_id === m.id)
      .map(({ id, file_name, content_type, size_bytes }) => ({
        id,
        file_name,
        content_type,
        size_bytes,
      })),
  }));
}

// Adds a message. Returns its id, or null if the case does not exist.
// translation: for an agent reply sent in the customer's language.
export async function addCaseMessage(
  caseId: number,
  senderId: number,
  senderRole: 'customer' | 'agent',
  body: string,
  translation?: { language: string; english: string }
): Promise<number | null> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('caseId', sql.Int, caseId)
    .input('senderId', sql.Int, senderId)
    .input('senderRole', sql.NVarChar(20), senderRole)
    .input('body', sql.NVarChar(sql.MAX), body)
    .input('language', sql.NVarChar(40), translation?.language ?? null)
    .input('english', sql.NVarChar(sql.MAX), translation?.english ?? null)
    .query(
      `INSERT INTO case_messages (case_id, sender_id, sender_role, body, language, english_body)
       OUTPUT INSERTED.id
       SELECT @caseId, @senderId, @senderRole, @body, @language, @english
       WHERE EXISTS (SELECT 1 FROM cases WHERE id = @caseId)`
    );
  return result.recordset[0]?.id ?? null;
}

// What a customer may see: no email addresses of agents and no translations
// (those are for agents).
export function forCustomer(rows: CaseMessageRow[]) {
  return rows.map(({ id, sender_role, body, created_at, attachments }) => ({
    id,
    sender_role,
    body,
    created_at,
    attachments,
  }));
}
