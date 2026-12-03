import sql from 'mssql';
import { getPool } from './db.js';

// Files attached to case messages (screenshots, PDFs, logs...). A file is
// uploaded first (message_id empty) and joined to a message when it is sent.
// Files are kept in the database, so there is nothing else to back up.

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_FILES_PER_MESSAGE = 5;
// Uploaded but never sent files are removed after this long.
const UNSENT_KEEP_HOURS = 24;

// The only kinds of file accepted, by extension. The type a browser or an
// email claims is not trusted: it is always taken from this list. No HTML,
// SVG, scripts or archives, which could carry something harmful.
const ALLOWED: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
  txt: 'text/plain',
  log: 'text/plain',
  csv: 'text/csv',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

export const ALLOWED_EXTENSIONS = Object.keys(ALLOWED);

// What a file of each kind must start with, so a renamed file is refused.
const SIGNATURES: Record<string, number[][]> = {
  'image/png': [[0x89, 0x50, 0x4e, 0x47]],
  'image/jpeg': [[0xff, 0xd8, 0xff]],
  'image/gif': [[0x47, 0x49, 0x46, 0x38]],
  'image/webp': [[0x52, 0x49, 0x46, 0x46]],
  'application/pdf': [[0x25, 0x50, 0x44, 0x46]],
  // docx and xlsx are zip files; doc and xls are older Office files.
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': [[0x50, 0x4b]],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': [[0x50, 0x4b]],
  'application/msword': [[0xd0, 0xcf, 0x11, 0xe0]],
  'application/vnd.ms-excel': [[0xd0, 0xcf, 0x11, 0xe0]],
};

// A safe file name: no folders, no control characters, not too long.
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').trim();
  if (cleaned.length <= 150) return cleaned;
  const dot = cleaned.lastIndexOf('.');
  const ext = dot > 0 ? cleaned.slice(dot) : '';
  return cleaned.slice(0, 150 - ext.length) + ext;
}

export type FileCheck =
  | { ok: true; fileName: string; contentType: string }
  | { ok: false; error: string };

// Decides whether a file may be attached, and its real type.
export function checkFile(name: string, data: Buffer): FileCheck {
  const fileName = cleanFileName(name);
  const ext = fileName.includes('.') ? fileName.split('.').pop()!.toLowerCase() : '';
  const contentType = ALLOWED[ext];
  if (!fileName || !contentType) {
    return {
      ok: false,
      error: `This kind of file cannot be attached. Allowed: ${ALLOWED_EXTENSIONS.join(', ')}.`,
    };
  }
  if (data.length === 0) return { ok: false, error: 'The file is empty.' };
  if (data.length > MAX_FILE_BYTES) {
    return { ok: false, error: 'A file can be up to 5 MB.' };
  }
  const signatures = SIGNATURES[contentType];
  if (signatures && !signatures.some((sig) => sig.every((b, i) => data[i] === b))) {
    return { ok: false, error: `This file is not a real .${ext} file.` };
  }
  return { ok: true, fileName, contentType };
}

export type AttachmentInfo = {
  id: number;
  file_name: string;
  content_type: string;
  size_bytes: number;
};

// Saves an uploaded file that is not sent yet. Also clears out old unsent ones.
export async function saveUnsentAttachment(
  caseId: number,
  userId: number,
  fileName: string,
  contentType: string,
  data: Buffer
): Promise<AttachmentInfo> {
  const pool = await getPool();
  await pool
    .request()
    .input('hours', sql.Int, UNSENT_KEEP_HOURS)
    .query(
      `DELETE FROM case_attachments
       WHERE message_id IS NULL AND created_at < DATEADD(hour, -@hours, SYSUTCDATETIME())`
    );
  const result = await pool
    .request()
    .input('caseId', sql.Int, caseId)
    .input('userId', sql.Int, userId)
    .input('name', sql.NVarChar(200), fileName)
    .input('type', sql.NVarChar(100), contentType)
    .input('size', sql.Int, data.length)
    .input('data', sql.VarBinary(sql.MAX), data)
    .query(
      `INSERT INTO case_attachments (case_id, uploaded_by, file_name, content_type, size_bytes, data)
       OUTPUT INSERTED.id, INSERTED.file_name, INSERTED.content_type, INSERTED.size_bytes
       VALUES (@caseId, @userId, @name, @type, @size, @data)`
    );
  return result.recordset[0];
}

// How many files this person has uploaded to the case but not sent yet.
export async function countUnsent(caseId: number, userId: number): Promise<number> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('caseId', sql.Int, caseId)
    .input('userId', sql.Int, userId)
    .query(
      `SELECT COUNT(*) AS n FROM case_attachments
       WHERE case_id = @caseId AND uploaded_by = @userId AND message_id IS NULL`
    );
  return result.recordset[0].n;
}

// True when every id is a file this person uploaded to this case and has
// not sent yet.
export async function unsentBelongTo(
  ids: number[],
  caseId: number,
  userId: number
): Promise<boolean> {
  if (ids.length === 0) return true;
  const pool = await getPool();
  const request = pool.request().input('caseId', sql.Int, caseId).input('userId', sql.Int, userId);
  ids.forEach((id, i) => request.input(`a${i}`, sql.Int, id));
  const result = await request.query(
    `SELECT COUNT(*) AS n FROM case_attachments
     WHERE case_id = @caseId AND uploaded_by = @userId AND message_id IS NULL
       AND id IN (${ids.map((_, i) => `@a${i}`).join(', ')})`
  );
  return result.recordset[0].n === new Set(ids).size;
}

// Joins uploaded files to the message they were sent with.
export async function attachToMessage(
  ids: number[],
  messageId: number,
  caseId: number,
  userId: number
): Promise<void> {
  if (ids.length === 0) return;
  const pool = await getPool();
  const request = pool
    .request()
    .input('messageId', sql.Int, messageId)
    .input('caseId', sql.Int, caseId)
    .input('userId', sql.Int, userId);
  ids.forEach((id, i) => request.input(`a${i}`, sql.Int, id));
  await request.query(
    `UPDATE case_attachments SET message_id = @messageId
     WHERE case_id = @caseId AND uploaded_by = @userId AND message_id IS NULL
       AND id IN (${ids.map((_, i) => `@a${i}`).join(', ')})`
  );
}

// Saves files that arrive already sent (attached to an email reply).
export async function saveSentAttachments(
  caseId: number,
  messageId: number,
  userId: number,
  files: { fileName: string; contentType: string; data: Buffer }[]
): Promise<void> {
  const pool = await getPool();
  for (const f of files) {
    await pool
      .request()
      .input('caseId', sql.Int, caseId)
      .input('messageId', sql.Int, messageId)
      .input('userId', sql.Int, userId)
      .input('name', sql.NVarChar(200), f.fileName)
      .input('type', sql.NVarChar(100), f.contentType)
      .input('size', sql.Int, f.data.length)
      .input('data', sql.VarBinary(sql.MAX), f.data)
      .query(
        `INSERT INTO case_attachments (case_id, message_id, uploaded_by, file_name, content_type, size_bytes, data)
         VALUES (@caseId, @messageId, @userId, @name, @type, @size, @data)`
      );
  }
}

// Removes a file the person uploaded but has not sent. False if not found.
export async function deleteUnsent(id: number, userId: number): Promise<boolean> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('id', sql.Int, id)
    .input('userId', sql.Int, userId)
    .query(
      'DELETE FROM case_attachments WHERE id = @id AND uploaded_by = @userId AND message_id IS NULL'
    );
  return (result.rowsAffected[0] ?? 0) > 0;
}

// The file details (without the file itself) of every sent file on a case.
export async function listCaseAttachments(caseId: number) {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('caseId', sql.Int, caseId)
    .query(
      `SELECT id, message_id, file_name, content_type, size_bytes
       FROM case_attachments
       WHERE case_id = @caseId AND message_id IS NOT NULL
       ORDER BY id`
    );
  return result.recordset as (AttachmentInfo & { message_id: number })[];
}

// One file with its contents, for downloading.
export async function getAttachment(id: number) {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('id', sql.Int, id)
    .query(
      `SELECT a.id, a.case_id, a.message_id, a.uploaded_by, a.file_name,
              a.content_type, a.data, c.user_id AS case_owner
       FROM case_attachments a JOIN cases c ON c.id = a.case_id
       WHERE a.id = @id`
    );
  return result.recordset[0] as
    | {
        id: number;
        case_id: number;
        message_id: number | null;
        uploaded_by: number;
        file_name: string;
        content_type: string;
        data: Buffer;
        case_owner: number;
      }
    | undefined;
}

// Content-Disposition header that works for any file name.
export function downloadHeader(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}
