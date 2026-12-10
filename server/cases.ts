import sql from 'mssql';
import { getPool } from './db.js';
import { searchTerms } from './kb.js';
import { caseNumberIn, likeContains } from './validation.js';
import { slaFor, type SlaInput } from './sla.js';
import { getCaseTags, hasTagsTable } from './tags.js';

export type Severity = 'low' | 'medium' | 'high' | 'urgent';

// What a case is about. Agents pick the categories they handle, and new
// cases go to a matching agent. The same list is in database/schema.sql.
export const CASE_CATEGORIES = [
  'login',
  'audio',
  'routing',
  'reports',
  'upgrades',
  'licences',
  'other',
] as const;
export type Category = (typeof CASE_CATEGORIES)[number];

export function isCategory(value: unknown): value is Category {
  return CASE_CATEGORIES.includes(value as Category);
}

export type NewCase = {
  title: string;
  description: string;
  severity: Severity;
  category: Category;
  conversationId?: number;
};

// Opens a case and assigns it straight away to the agent who handles its
// category and has the fewest open or in-progress cases. If no agent handles
// the category, the case stays unassigned for any agent to pick up.
export async function createCase(
  userId: number,
  data: NewCase
): Promise<{ id: number; assignedTo: number | null }> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('userId', sql.Int, userId)
    .input('conversationId', sql.Int, data.conversationId ?? null)
    .input('title', sql.NVarChar(200), data.title)
    .input('description', sql.NVarChar(sql.MAX), data.description)
    .input('severity', sql.NVarChar(20), data.severity)
    .input('category', sql.NVarChar(40), data.category)
    .query(
      `DECLARE @agent INT = (
         SELECT TOP 1 u.id
         FROM users u
         JOIN agent_skills s ON s.user_id = u.id AND s.category = @category
         WHERE u.role = 'agent'
         ORDER BY (SELECT COUNT(*) FROM cases c
                   WHERE c.assigned_to = u.id AND c.status IN ('open', 'in_progress')),
                  u.id
       );
       INSERT INTO cases (user_id, conversation_id, title, description, severity, category, assigned_to)
       OUTPUT INSERTED.id, INSERTED.assigned_to AS assignedTo
       VALUES (@userId, @conversationId, @title, @description, @severity, @category, @agent);`
    );
  return result.recordset[0];
}

// A customer's own cases. unread_replies counts agent messages the customer
// has not opened yet (for the badge on My cases).
export async function listCasesForUser(userId: number) {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('userId', sql.Int, userId)
    .query(
      `SELECT c.id, c.title, c.description, c.severity, c.status, c.category,
              c.created_at, c.updated_at, c.rating, c.rating_comment, c.merged_into,
              (SELECT COUNT(*) FROM case_messages m
               WHERE m.case_id = c.id AND m.sender_role = 'agent'
                 AND (c.customer_read_at IS NULL OR m.created_at > c.customer_read_at)
              ) AS unread_replies
       FROM cases c
       WHERE c.user_id = @userId
       ORDER BY c.id DESC`
    );
  return result.recordset;
}

// The customer has seen the agent's replies on this case.
export async function markCaseRead(caseId: number, userId: number): Promise<void> {
  const pool = await getPool();
  await pool
    .request()
    .input('id', sql.Int, caseId)
    .input('userId', sql.Int, userId)
    .query(
      'UPDATE cases SET customer_read_at = SYSUTCDATETIME() WHERE id = @id AND user_id = @userId'
    );
}

// ---------- Possible duplicate cases ----------

// How alike two texts are: the share of the shorter text's search words that
// also appear in the other one (0 = nothing in common, 1 = all of them).
export function similarity(a: string, b: string): number {
  const ta = new Set(searchTerms(a));
  const tb = new Set(searchTerms(b));
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  return shared / Math.min(ta.size, tb.size);
}

// Treat cases as possible duplicates from this score, with at least
// MIN_SHARED_WORDS words in common so tiny titles do not all match.
export const DUPLICATE_THRESHOLD = 0.5;
const MIN_SHARED_WORDS = 2;

export function looksLikeDuplicate(a: string, b: string): boolean {
  const shared = searchTerms(a).filter((t) => new Set(searchTerms(b)).has(t));
  return new Set(shared).size >= MIN_SHARED_WORDS && similarity(a, b) >= DUPLICATE_THRESHOLD;
}

// The customer's open or in-progress cases that look like the new one.
export async function findSimilarOpenCases(
  userId: number,
  title: string,
  description: string
) {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('userId', sql.Int, userId)
    .query(
      `SELECT id, title, description, status, created_at FROM cases
       WHERE user_id = @userId AND status IN ('open', 'in_progress')
       ORDER BY id DESC`
    );
  const newText = `${title} ${description}`;
  return result.recordset
    .filter((c: { title: string; description: string }) =>
      looksLikeDuplicate(newText, `${c.title} ${c.description}`)
    )
    .slice(0, 3)
    .map((c: { id: number; title: string; status: string; created_at: Date }) => ({
      id: c.id,
      title: c.title,
      status: c.status,
      created_at: c.created_at,
    }));
}

// Why the AI shows the case form. Only used to spot knowledge gaps.
export const CASE_FORM_REASONS = [
  'not_in_knowledge_base',
  'customer_request',
  'urgent',
  'not_solved',
];

// Reads the reason from the AI's case form arguments, or null if it is
// missing or not one of the known reasons.
export function caseFormReason(rawArguments: string): string | null {
  try {
    const reason = JSON.parse(rawArguments).reason;
    return CASE_FORM_REASONS.includes(reason) ? reason : null;
  } catch {
    return null;
  }
}

export const CASE_FORM_TOOL = {
  type: 'function' as const,
  function: {
    name: 'open_case_form',
        description:
      'Show the customer a case form with a draft already filled in. The customer reviews it and submits it themselves. Call this when the customer wants to open a case or has an issue that needs a human agent.',
    parameters: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'A short title for the case, under 100 characters.',
        },
        description: {
          type: 'string',
          description:
            'What happened, when it started, the product affected, how many users are affected, and any error messages.',
        },
        severity: {
          type: 'string',
          enum: ['low', 'medium', 'high', 'urgent'],
          description:
            'urgent = Severity 1, high = Severity 2, medium = Severity 3, low = Severity 4.',
        },
        category: {
          type: 'string',
          enum: CASE_CATEGORIES,
          description:
            'What the case is about. login = logging in, passwords, locked accounts. audio = no audio, one-way audio, poor call quality. routing = calls not reaching agents, queues, skills. reports = reports and dashboards. upgrades = upgrades, patches, versions. licences = licences, contracts, pricing. other = anything else.',
        },
        reason: {
          type: 'string',
          enum: CASE_FORM_REASONS,
          description:
            'Why the form is shown. not_in_knowledge_base = no article you found actually answers the question (even if the search returned some articles). customer_request = the customer asked for a case or a human. urgent = outage, angry customer, legal or safety. not_solved = the article steps did not fix the problem.',
        },
      },
      required: ['title', 'description', 'severity', 'category', 'reason'],
    },
  },
};

const SEVERITIES = ['low', 'medium', 'high', 'urgent'];

// Checks the arguments the AI sent. Returns null if anything is wrong.
export function parseNewCase(
  rawArguments: string,
  conversationId: number
): NewCase | null {
  try {
    const args = JSON.parse(rawArguments);
    if (
      typeof args.title !== 'string' ||
      args.title.trim() === '' ||
      typeof args.description !== 'string' ||
      args.description.trim() === '' ||
      !SEVERITIES.includes(args.severity)
    ) {
      return null;
    }
    return {
      title: args.title.trim().slice(0, 200),
      description: args.description.trim(),
      severity: args.severity as Severity,
      // An unknown or missing category is filed as "other".
      category: isCategory(args.category) ? args.category : 'other',
      conversationId,
    };
  } catch {
    return null;
  }
}



// ---------- Agent functions (only used by routes protected with requireAgent) ----------

export const CASE_STATUSES = ['open', 'in_progress', 'resolved', 'closed'];

// All cases, urgent first. Optional filters by status and severity.
// The agent_read_at column comes from a later schema.sql. Until it has been
// run, cases simply show no unread count (instead of the dashboard failing).
let agentReadColumn = false;
let warnedNoColumn = false;
async function hasAgentReadColumn(): Promise<boolean> {
  if (agentReadColumn) return true;
  const pool = await getPool();
  const result = await pool
    .request()
    .query("SELECT COL_LENGTH('dbo.cases', 'agent_read_at') AS len");
  agentReadColumn = result.recordset[0]?.len != null;
  if (!agentReadColumn && !warnedNoColumn) {
    warnedNoColumn = true;
    console.warn('[cases] Run database/schema.sql to show unread customer messages to agents.');
  }
  return agentReadColumn;
}

// An agent has looked at the customer messages on this case.
export async function markCaseReadByAgent(caseId: number): Promise<void> {
  if (!(await hasAgentReadColumn())) return;
  const pool = await getPool();
  await pool
    .request()
    .input('id', sql.Int, caseId)
    .query('UPDATE cases SET agent_read_at = SYSUTCDATETIME() WHERE id = @id');
}

export type CaseFilter = {
  status?: string;
  severity?: string;
  category?: string;
  // A user id = cases assigned to that agent; 'unassigned' = nobody's yet.
  assignee?: number | 'unassigned';
  // Words to find in the case, its customer's email, the messages or the
  // internal notes; "#17" also finds case 17.
  search?: string;
  // Only cases created in the last this many days.
  createdWithinDays?: number;
  // Only cases with this tag (already tidied by normaliseTag).
  tag?: string;
};

// Adds the filter's values to a request and returns the matching WHERE
// conditions. The query must call the case "c" and its customer "u".
// Shared by the case list and the spreadsheet export, so both show the same cases.
export function caseFilterSql(request: sql.Request, filter: CaseFilter): string {
  request
    .input('status', sql.NVarChar(20), filter.status ?? null)
    .input('severity', sql.NVarChar(20), filter.severity ?? null)
    .input('category', sql.NVarChar(40), filter.category ?? null)
    .input(
      'assignee',
      sql.Int,
      typeof filter.assignee === 'number' ? filter.assignee : null
    )
    .input('unassigned', sql.Bit, filter.assignee === 'unassigned')
    .input('search', sql.NVarChar(400), filter.search ? likeContains(filter.search) : null)
    .input('caseNumber', sql.Int, filter.search ? caseNumberIn(filter.search) : null)
    .input('days', sql.Int, filter.createdWithinDays ?? null);
  // Only added when used, so the list still works before schema.sql adds case_tags.
  let tagCondition = '';
  if (filter.tag) {
    request.input('tag', sql.NVarChar(24), filter.tag);
    tagCondition =
      'AND EXISTS (SELECT 1 FROM case_tags t WHERE t.case_id = c.id AND t.tag = @tag)';
  }
  return `(@status IS NULL OR c.status = @status)
         AND (@severity IS NULL OR c.severity = @severity)
         AND (@category IS NULL OR c.category = @category)
         AND (@assignee IS NULL OR c.assigned_to = @assignee)
         AND (@unassigned = 0 OR c.assigned_to IS NULL)
         AND (@days IS NULL OR c.created_at >= DATEADD(day, -@days, SYSUTCDATETIME()))
         AND (@search IS NULL
              OR c.id = @caseNumber
              OR c.title LIKE @search
              OR c.description LIKE @search
              OR u.email LIKE @search
              OR EXISTS (SELECT 1 FROM case_messages m
                         WHERE m.case_id = c.id AND m.body LIKE @search)
              OR EXISTS (SELECT 1 FROM case_notes n
                         WHERE n.case_id = c.id AND n.note LIKE @search))
         ${tagCondition}`;
}

export async function listAllCases(filter: CaseFilter) {
  const pool = await getPool();
  // unread_messages: customer messages no agent has read yet.
  // last_customer_message_id: lets the dashboard notice a new message.
  const unread = (await hasAgentReadColumn())
    ? `(SELECT COUNT(*) FROM case_messages m
        WHERE m.case_id = c.id AND m.sender_role = 'customer'
          AND (c.agent_read_at IS NULL OR m.created_at > c.agent_read_at))`
    : '0';
  // The case's tags as one text ('outage,vip'), once the table exists.
  const tags = (await hasTagsTable())
    ? `STUFF((SELECT ',' + t.tag FROM case_tags t WHERE t.case_id = c.id
               ORDER BY t.tag FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), 1, 1, '')`
    : 'NULL';
  const request = pool.request();
  const where = caseFilterSql(request, filter);
  const result = await request
    .query(
      `SELECT c.id, c.title, c.severity, c.status, c.category, c.created_at, c.assigned_to,
              c.merged_into, u.email AS customer_email, a.email AS assigned_email,
              ${unread} AS unread_messages,
              (SELECT MAX(m.id) FROM case_messages m
               WHERE m.case_id = c.id AND m.sender_role = 'customer') AS last_customer_message_id,
              (SELECT MIN(m.created_at) FROM case_messages m
               WHERE m.case_id = c.id AND m.sender_role = 'agent') AS first_reply_at,
              ${tags} AS tags
       FROM cases c
       JOIN users u ON u.id = c.user_id
       LEFT JOIN users a ON a.id = c.assigned_to
       WHERE ${where}
       ORDER BY CASE c.severity
                  WHEN 'urgent' THEN 1
                  WHEN 'high' THEN 2
                  WHEN 'medium' THEN 3
                  ELSE 4
                END,
                c.id DESC`
    );
  return result.recordset.map((r: SlaInput & { tags: string | null }) => ({
    ...r,
    ...slaFor(r),
    tags: r.tags ? r.tags.split(',') : [],
  }));
}

// One case with the chat transcript that led to it.
export async function getCaseDetail(caseId: number) {
  const pool = await getPool();
  const caseResult = await pool
    .request()
    .input('id', sql.Int, caseId)
    .query(
      `SELECT c.id, c.title, c.description, c.severity, c.status,
              c.created_at, c.updated_at, c.conversation_id, c.assigned_to,
              c.rating, c.rating_comment, c.rated_at, c.category, c.merged_into,
              u.email AS customer_email, a.email AS assigned_email,
              (SELECT MIN(m.created_at) FROM case_messages m
               WHERE m.case_id = c.id AND m.sender_role = 'agent') AS first_reply_at
       FROM cases c
       JOIN users u ON u.id = c.user_id
       LEFT JOIN users a ON a.id = c.assigned_to
       WHERE c.id = @id`
    );
  const row = caseResult.recordset[0];
  if (!row) return null;

  let messages: { role: string; content: string; created_at: Date }[] = [];
  if (row.conversation_id !== null) {
    const m = await pool
      .request()
      .input('cid', sql.Int, row.conversation_id)
      .query(
        'SELECT role, content, created_at FROM messages WHERE conversation_id = @cid ORDER BY id'
      );
    messages = m.recordset;
  }
  return {
    case: { ...row, ...slaFor(row), tags: await getCaseTags(caseId) },
    messages,
  };
}

// Returns false if no case with that id exists.
export async function setCaseStatus(
  caseId: number,
  status: string
): Promise<boolean> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('id', sql.Int, caseId)
    .input('status', sql.NVarChar(20), status)
    .query(
      'UPDATE cases SET status = @status, updated_at = SYSUTCDATETIME() WHERE id = @id'
    );
  return (result.rowsAffected[0] ?? 0) > 0;
}

// Assigns a case to an agent (or unassigns it with null).
// Returns false if the case does not exist or the user is not an agent.
export async function assignCase(
  caseId: number,
  agentId: number | null
): Promise<boolean> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('id', sql.Int, caseId)
    .input('agent', sql.Int, agentId)
    .query(
      `UPDATE cases
       SET assigned_to = @agent, updated_at = SYSUTCDATETIME()
       WHERE id = @id
         AND (@agent IS NULL
              OR EXISTS (SELECT 1 FROM users WHERE id = @agent AND role = 'agent'))`
    );
  return (result.rowsAffected[0] ?? 0) > 0;
}

export async function listAgents() {
  const pool = await getPool();
  const result = await pool
    .request()
    .query("SELECT id, email FROM users WHERE role = 'agent' ORDER BY email");
  return result.recordset;
}

// ---------- Internal notes (agents only) ----------

export async function listCaseNotes(caseId: number) {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('caseId', sql.Int, caseId)
    .query(
      `SELECT n.id, n.note, n.created_at, u.email AS author_email
       FROM case_notes n
       JOIN users u ON u.id = n.author_id
       WHERE n.case_id = @caseId
       ORDER BY n.id`
    );
  return result.recordset;
}

// Returns false if the case does not exist.
export async function addCaseNote(
  caseId: number,
  authorId: number,
  note: string
): Promise<boolean> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('caseId', sql.Int, caseId)
    .input('authorId', sql.Int, authorId)
    .input('note', sql.NVarChar(sql.MAX), note)
    .query(
      `INSERT INTO case_notes (case_id, author_id, note)
       SELECT @caseId, @authorId, @note
       WHERE EXISTS (SELECT 1 FROM cases WHERE id = @caseId)`
    );
  return (result.rowsAffected[0] ?? 0) > 0;
}
// Returns false if no case with that id exists.
export async function setCaseCategory(
  caseId: number,
  category: Category
): Promise<boolean> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('id', sql.Int, caseId)
    .input('category', sql.NVarChar(40), category)
    .query(
      'UPDATE cases SET category = @category, updated_at = SYSUTCDATETIME() WHERE id = @id'
    );
  return (result.rowsAffected[0] ?? 0) > 0;
}

// ---------- Agent skills: the categories each agent handles ----------

export async function getAgentSkills(userId: number): Promise<Category[]> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('userId', sql.Int, userId)
    .query('SELECT category FROM agent_skills WHERE user_id = @userId');
  return result.recordset.map((r: { category: Category }) => r.category);
}

// Replaces an agent's skills with the given list.
export async function setAgentSkills(
  userId: number,
  categories: Category[]
): Promise<void> {
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    await new sql.Request(tx)
      .input('userId', sql.Int, userId)
      .query('DELETE FROM agent_skills WHERE user_id = @userId');
    for (const category of new Set(categories)) {
      await new sql.Request(tx)
        .input('userId', sql.Int, userId)
        .input('category', sql.NVarChar(40), category)
        .query('INSERT INTO agent_skills (user_id, category) VALUES (@userId, @category)');
    }
    await tx.commit();
  } catch (err) {
    await tx.rollback();
    throw err;
  }
}

// Every agent with their skills and how many open cases they have, so the
// team can see who handles what.
export async function listTeamSkills() {
  const pool = await getPool();
  const result = await pool.request().query(
    `SELECT u.id, u.email,
            STUFF((SELECT ',' + s.category FROM agent_skills s
                   WHERE s.user_id = u.id ORDER BY s.category
                   FOR XML PATH('')), 1, 1, '') AS categories,
            (SELECT COUNT(*) FROM cases c
             WHERE c.assigned_to = u.id AND c.status IN ('open', 'in_progress')) AS open_cases
     FROM users u
     WHERE u.role = 'agent'
     ORDER BY u.email`
  );
  return result.recordset.map(
    (r: { id: number; email: string; categories: string | null; open_cases: number }) => ({
      id: r.id,
      email: r.email,
      categories: r.categories ? r.categories.split(',') : [],
      openCases: r.open_cases,
    })
  );
}

// ---------- For email notifications ----------

// The few case details an agent email needs, and the assigned agent's email.
export async function getCaseForEmail(caseId: number): Promise<{
  id: number;
  title: string;
  severity: string;
  category: string;
  status: string;
  assignedEmail: string | null;
  customerEmail: string | null;
  lastAgentEmail: string | null;
} | null> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('id', sql.Int, caseId)
    .query(
      `SELECT c.id, c.title, c.severity, c.category, c.status,
              a.email AS assignedEmail, u.email AS customerEmail,
              -- the agent who last replied to the customer on this case
              (SELECT TOP 1 ag.email FROM case_messages m
               JOIN users ag ON ag.id = m.sender_id AND ag.role = 'agent'
               WHERE m.case_id = c.id AND m.sender_role = 'agent'
               ORDER BY m.id DESC) AS lastAgentEmail
       FROM cases c
       LEFT JOIN users a ON a.id = c.assigned_to AND a.role = 'agent'
       LEFT JOIN users u ON u.id = c.user_id AND u.role = 'customer'
       WHERE c.id = @id`
    );
  return result.recordset[0] ?? null;
}

// ---------- Agent email settings: which emails each agent wants ----------

export type AgentEmailKind = 'caseAssigned' | 'customerReply' | 'urgentUnassigned';
export type AgentEmailSettings = Record<AgentEmailKind, boolean>;

// The database column for each kind of email. Only these fixed names are ever
// put into SQL text.
const EMAIL_SETTING_COLUMNS: Record<AgentEmailKind, string> = {
  caseAssigned: 'case_assigned',
  customerReply: 'customer_reply',
  urgentUnassigned: 'urgent_unassigned',
};

// An agent with no saved settings gets every email.
export async function getAgentEmailSettings(userId: number): Promise<AgentEmailSettings> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('userId', sql.Int, userId)
    .query(
      `SELECT case_assigned, customer_reply, urgent_unassigned
       FROM agent_email_settings WHERE user_id = @userId`
    );
  const row = result.recordset[0];
  return {
    caseAssigned: row ? Boolean(row.case_assigned) : true,
    customerReply: row ? Boolean(row.customer_reply) : true,
    urgentUnassigned: row ? Boolean(row.urgent_unassigned) : true,
  };
}

export async function setAgentEmailSettings(
  userId: number,
  s: AgentEmailSettings
): Promise<void> {
  const pool = await getPool();
  await pool
    .request()
    .input('userId', sql.Int, userId)
    .input('caseAssigned', sql.Bit, s.caseAssigned)
    .input('customerReply', sql.Bit, s.customerReply)
    .input('urgentUnassigned', sql.Bit, s.urgentUnassigned)
    .query(
      `UPDATE agent_email_settings
       SET case_assigned = @caseAssigned, customer_reply = @customerReply,
           urgent_unassigned = @urgentUnassigned
       WHERE user_id = @userId;
       IF @@ROWCOUNT = 0
         INSERT INTO agent_email_settings (user_id, case_assigned, customer_reply, urgent_unassigned)
         VALUES (@userId, @caseAssigned, @customerReply, @urgentUnassigned);`
    );
}

// The agents who want this kind of email.
export async function listAgentEmails(kind: AgentEmailKind): Promise<string[]> {
  const column = EMAIL_SETTING_COLUMNS[kind];
  const pool = await getPool();
  const result = await pool.request().query(
    `SELECT u.email FROM users u
     LEFT JOIN agent_email_settings s ON s.user_id = u.id
     WHERE u.role = 'agent' AND COALESCE(s.${column}, 1) = 1
     ORDER BY u.email`
  );
  return result.recordset.map((r: { email: string }) => r.email);
}

// Whether the agent with this email wants this kind of email.
export async function agentWantsEmail(email: string, kind: AgentEmailKind): Promise<boolean> {
  const column = EMAIL_SETTING_COLUMNS[kind];
  const pool = await getPool();
  const result = await pool
    .request()
    .input('email', sql.NVarChar(255), email)
    .query(
      `SELECT COALESCE(s.${column}, 1) AS wanted FROM users u
       LEFT JOIN agent_email_settings s ON s.user_id = u.id
       WHERE u.email = @email AND u.role = 'agent'`
    );
  return Boolean(result.recordset[0]?.wanted);
}

// Who a case is assigned to right now (null = nobody). Undefined if the case
// does not exist.
export async function getCaseAssignee(caseId: number): Promise<number | null | undefined> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('id', sql.Int, caseId)
    .query('SELECT assigned_to FROM cases WHERE id = @id');
  const row = result.recordset[0];
  return row ? row.assigned_to : undefined;
}
