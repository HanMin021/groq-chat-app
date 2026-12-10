import type { CaseCategory } from './categories';

const API_URL = import.meta.env.VITE_API_URL as string;

export type Conversation = { id: number; title: string; created_at: string };
export type Message = {
  role: 'user' | 'assistant';
  content: string;
  // Saved answers have an id; the customer's thumbs up (1) or down (-1).
  id?: number;
  feedback?: 1 | -1 | null;
  // The knowledge base articles an answer was based on.
  sources?: ArticleSource[];
};
export type ArticleSource = { id: number; title: string };
export type CaseDraft = {
  title: string;
  description: string;
  severity: 'low' | 'medium' | 'high' | 'urgent';
  // Filled in by the AI; a blank form starts without one.
  category?: CaseCategory;
};

let onUnauthorized: (() => void) | undefined;

// App.tsx registers a function here that logs the user out.
export function setUnauthorizedHandler(handler: (() => void) | undefined) {
  onUnauthorized = handler;
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string
): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  const data = await res.json().catch(() => ({}));
    if (res.status === 401 && token) onUnauthorized?.();
  if (!res.ok) throw new Error(data.error ?? 'Request failed');
  return data as T;
}

export function register(email: string, password: string) {
  return request<{ token: string }>('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

// ---------- Forgot password ----------

export function forgotPassword(email: string) {
  return request<{ message: string }>('/auth/forgot-password', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

export function checkResetLink(resetToken: string) {
  return request<{ valid: boolean }>('/auth/reset-password/check', {
    method: 'POST',
    body: JSON.stringify({ token: resetToken }),
  });
}

// Sets the new password and logs in.
export function resetPassword(resetToken: string, password: string) {
  return request<{ token: string }>('/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({ token: resetToken, password }),
  });
}

export function login(email: string, password: string) {
  return request<{ token: string }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

export function listConversations(token: string) {
  return request<Conversation[]>('/conversations', {}, token);
}

export function getMessages(token: string, conversationId: number) {
  return request<Message[]>(
    `/conversations/${conversationId}/messages`,
    {},
    token
  );
}

// What the server sends while it writes a reply (one JSON object per line).
export type ChatStreamEvent =
  | { type: 'start'; conversationId: number }
  | { type: 'delta'; text: string }
  | { type: 'reset' }
  | {
      type: 'done';
      reply: string;
      messageId: number;
      sources?: ArticleSource[];
      caseForm?: CaseDraft;
    }
  | { type: 'error'; error: string };

// Sends a chat message and calls onEvent for each piece of the reply as it
// arrives. Resolves when the reply is finished.
export async function sendMessage(
  token: string,
  message: string,
  conversationId: number | undefined,
  voice: boolean,
  onEvent: (event: ChatStreamEvent) => void
): Promise<void> {
  const res = await fetch(`${API_URL}/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ message, conversationId, voice }),
  });

  // Errors before the reply starts (login, validation, rate limit) are plain JSON.
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) onUnauthorized?.();
    throw new Error(data.error ?? 'Request failed');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finished = false;

  function handleLine(line: string) {
    if (!line.trim()) return;
    const event = JSON.parse(line) as ChatStreamEvent;
    if (event.type === 'done' || event.type === 'error') finished = true;
    onEvent(event);
  }

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf('\n');
    while (newline !== -1) {
      handleLine(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf('\n');
    }
  }
  handleLine(buffer + decoder.decode());

  if (!finished) {
    throw new Error('The connection was lost before the reply finished. Please try again.');
  }
}

export function createCase(
  token: string,
  data: CaseDraft & { conversationId?: number }
) {
  return request<{ caseNumber: number }>(
    '/cases',
    {
      method: 'POST',
      body: JSON.stringify(data),
    },
    token
  );
}

export function deleteConversation(token: string, conversationId: number) {
  return request<Record<string, never>>(
    `/conversations/${conversationId}`,
    { method: 'DELETE' },
    token
  );
}

// ---------- Agent features ----------

export type UserProfile = {
  id: number;
  email: string;
  role: 'customer' | 'agent';
};

export type CaseSeverity = CaseDraft['severity'];
export type CaseStatus = 'open' | 'in_progress' | 'resolved' | 'closed';

export type AgentCaseSummary = {
  id: number;
  title: string;
  severity: CaseSeverity;
  status: CaseStatus;
  created_at: string;
  assigned_to: number | null;
  customer_email: string;
  assigned_email: string | null;
  category: CaseCategory;
  // Customer messages no agent has read yet (only in the case list).
  unread_messages?: number;
  // The newest customer message, so the dashboard notices a new one.
  last_customer_message_id?: number | null;
  // Set when this case was merged into another one (it is then closed).
  merged_into?: number | null;
  // Reply target (SLA): minutes allowed for the first reply at this severity.
  sla_minutes: number;
  // When the first reply is due; null once replied, or when resolved/closed.
  reply_due_at: string | null;
  // When an agent first replied to the customer, if they have.
  first_reply_at: string | null;
  // Agents' labels on the case, e.g. ['outage', 'vip'].
  tags: string[];
};

export type AgentCaseDetail = {
  case: AgentCaseSummary & {
    description: string;
    updated_at: string;
    conversation_id: number | null;
    rating: number | null;
    rating_comment: string | null;
    rated_at: string | null;
  };
  messages: { role: 'user' | 'assistant'; content: string; created_at: string }[];
};

export type CaseNote = {
  id: number;
  note: string;
  created_at: string;
  author_email: string;
};

export type AgentUser = { id: number; email: string };

export function getMe(token: string) {
  return request<UserProfile>('/me', {}, token);
}

export type CaseListFilter = {
  status?: string;
  severity?: string;
  category?: string;
  // 'me' = assigned to me, 'unassigned' = nobody's yet
  assignee?: string;
  // Words to look for; '#17' finds case 17.
  q?: string;
  // '1d', '7d' or '30d': created within the last day, week or month.
  created?: string;
  // Only cases with this tag.
  tag?: string;
};

function caseFilterParams(filter: CaseListFilter): URLSearchParams {
  const params = new URLSearchParams();
  if (filter.status) params.set('status', filter.status);
  if (filter.severity) params.set('severity', filter.severity);
  if (filter.category) params.set('category', filter.category);
  if (filter.assignee) params.set('assignee', filter.assignee);
  if (filter.q) params.set('q', filter.q);
  if (filter.created) params.set('created', filter.created);
  if (filter.tag) params.set('tag', filter.tag);
  return params;
}

export function listAgentCases(token: string, filter: CaseListFilter) {
  const query = caseFilterParams(filter).toString();
  return request<AgentCaseSummary[]>(
    `/agent/cases${query ? `?${query}` : ''}`,
    {},
    token
  );
}

export function getAgentCase(token: string, caseId: number) {
  return request<AgentCaseDetail>(`/agent/cases/${caseId}`, {}, token);
}

export function updateAgentCase(
  token: string,
  caseId: number,
  changes: {
    status?: CaseStatus;
    assignedTo?: number | null;
    category?: CaseCategory;
  }
) {
  return request<AgentCaseDetail>(
    `/agent/cases/${caseId}`,
    { method: 'PATCH', body: JSON.stringify(changes) },
    token
  );
}

// The cases matching the list's filters, as an Excel file.
export async function downloadCasesReport(
  token: string,
  filter: CaseListFilter
): Promise<{ blob: Blob; fileName: string }> {
  const params = caseFilterParams(filter);
  // Dates in the file are shown in the agent's own time zone.
  params.set('tz', String(-new Date().getTimezoneOffset()));
  const res = await fetch(`${API_URL}/agent/reports/cases.xlsx?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) onUnauthorized?.();
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error ?? 'Could not download the report');
  }
  // Named after today's date where the agent is (the browser hides the
  // server's file name from the page, as the server is on another address).
  const d = new Date();
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { blob: await res.blob(), fileName: `cases-${day}.xlsx` };
}

// ---------- Merging duplicate cases (agents) ----------

export type MergeCandidate = {
  id: number;
  title: string;
  status: CaseStatus;
  created_at: string;
  // Its title and description look like the same problem.
  likely_duplicate: boolean;
};

export function listMergeCandidates(token: string, caseId: number) {
  return request<MergeCandidate[]>(`/agent/cases/${caseId}/merge-candidates`, {}, token);
}

// Moves everything from caseId into another case and closes caseId.
export function mergeCase(token: string, caseId: number, into: number) {
  return request<{ mergedInto: number; movedMessages: number; movedNotes: number }>(
    `/agent/cases/${caseId}/merge`,
    { method: 'POST', body: JSON.stringify({ into }) },
    token
  );
}

export function listAgentUsers(token: string) {
  return request<AgentUser[]>('/agent/agents', {}, token);
}

// ---------- Bulk actions, tags and "who else is viewing" ----------

export type BulkChanges = {
  status?: CaseStatus;
  assignedTo?: number | null;
  addTag?: string;
};

export type BulkResult = {
  updated: number[];
  skipped: { id: number; reason: string }[];
};

// Changes many cases at once from the dashboard.
export function bulkUpdateCases(token: string, ids: number[], changes: BulkChanges) {
  return request<BulkResult>(
    '/agent/cases/bulk',
    { method: 'POST', body: JSON.stringify({ ids, ...changes }) },
    token
  );
}

export type TagCount = { tag: string; count: number };

// Every tag in use, most used first.
export function listTags(token: string) {
  return request<TagCount[]>('/agent/tags', {}, token);
}

// Replaces a case's tags; returns them tidied (lower case, sorted).
export function setCaseTags(token: string, caseId: number, tags: string[]) {
  return request<{ tags: string[] }>(
    `/agent/cases/${caseId}/tags`,
    { method: 'PUT', body: JSON.stringify({ tags }) },
    token
  );
}

// "I have this case open." Returns the other agents who have it open too.
export function sendViewing(token: string, caseId: number) {
  return request<{ viewers: string[] }>(
    `/agent/cases/${caseId}/viewing`,
    { method: 'POST' },
    token
  );
}

// "I closed this case." keepalive lets it finish even when the tab is closing.
export function stopViewing(token: string, caseId: number) {
  void fetch(`${API_URL}/agent/cases/${caseId}/viewing`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
    keepalive: true,
  }).catch(() => {});
}

export function listCaseNotes(token: string, caseId: number) {
  return request<CaseNote[]>(`/agent/cases/${caseId}/notes`, {}, token);
}

export function addCaseNote(token: string, caseId: number, note: string) {
  return request<CaseNote[]>(
    `/agent/cases/${caseId}/notes`,
    { method: 'POST', body: JSON.stringify({ note }) },
    token
  );
}

// ---------- Customer: my own cases ----------

export type MyCase = {
  id: number;
  title: string;
  description: string;
  severity: CaseSeverity;
  status: CaseStatus;
  created_at: string;
  updated_at: string;
  rating: number | null;
  rating_comment: string | null;
  category: CaseCategory;
  // Agent messages the customer has not opened yet.
  unread_replies: number;
  // Set when this case was merged into another one.
  merged_into: number | null;
};

export function listMyCases(token: string) {
  return request<MyCase[]>('/cases', {}, token);
}

// ---------- Case messages (customer <-> agent) ----------

export type Attachment = {
  id: number;
  file_name: string;
  content_type: string;
  size_bytes: number;
};

export type CaseMessage = {
  id: number;
  sender_role: 'customer' | 'agent';
  body: string;
  created_at: string;
  // Agents only (customers do not get these).
  sender_email?: string;
  // The language the message is in; null = not checked yet.
  language?: string | null;
  // The English version, when the message is in another language.
  english_body?: string | null;
  attachments: Attachment[];
};

// Customer side: only works for the customer's own cases.
export function listCaseMessages(token: string, caseId: number) {
  return request<CaseMessage[]>(`/cases/${caseId}/messages`, {}, token);
}

export function sendCaseMessage(
  token: string,
  caseId: number,
  body: string,
  attachmentIds: number[] = []
) {
  return request<CaseMessage[]>(
    `/cases/${caseId}/messages`,
    { method: 'POST', body: JSON.stringify({ body, attachmentIds }) },
    token
  );
}

// Agent side: works for any case, agents only.
export function listAgentCaseMessages(token: string, caseId: number) {
  return request<CaseMessage[]>(`/agent/cases/${caseId}/messages`, {}, token);
}

export function sendAgentCaseMessage(
  token: string,
  caseId: number,
  body: string,
  attachmentIds: number[] = [],
  // When the reply was translated: the language and the agent's English.
  translation?: { language: string; english: string }
) {
  return request<CaseMessage[]>(
    `/agent/cases/${caseId}/messages`,
    { method: 'POST', body: JSON.stringify({ body, attachmentIds, translation }) },
    token
  );
}

// ---------- Files on case messages ----------

// Uploads one file; it is sent later with a message.
export async function uploadAttachment(token: string, caseId: number, file: File) {
  const res = await fetch(`${API_URL}/cases/${caseId}/attachments`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/octet-stream',
      'X-File-Name': encodeURIComponent(file.name),
    },
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) onUnauthorized?.();
  if (!res.ok) throw new Error(data.error ?? 'Could not upload the file');
  return data as Attachment;
}

// Removes a file that was uploaded but not sent.
export function deleteAttachment(token: string, id: number) {
  return request<unknown>(`/attachments/${id}`, { method: 'DELETE' }, token);
}

// The file itself, to show or save.
export async function downloadAttachment(token: string, id: number): Promise<Blob> {
  const res = await fetch(`${API_URL}/attachments/${id}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) onUnauthorized?.();
  if (!res.ok) throw new Error('Could not open the file');
  return res.blob();
}

// ---------- Translation (agents) ----------

export function translateReply(token: string, caseId: number, text: string, language: string) {
  return request<{ translated: string }>(
    `/agent/cases/${caseId}/translate-reply`,
    { method: 'POST', body: JSON.stringify({ text, language }) },
    token
  );
}

// Translates older customer messages that were never checked.
export function translateCaseMessages(token: string, caseId: number) {
  return request<CaseMessage[]>(
    `/agent/cases/${caseId}/translate-messages`,
    { method: 'POST' },
    token
  );
}

// ---------- Case history (agents) ----------

export type HistoryItem = {
  kind:
    | 'created'
    | 'status'
    | 'assigned'
    | 'category'
    | 'rated'
    | 'message'
    | 'note'
    | 'merged_into'
    | 'merged_in'
    | 'tags';
  at: string;
  actor: string | null;
  actor_role: 'customer' | 'agent' | null;
  detail: string | null;
  files: number;
};

export function getCaseHistory(token: string, caseId: number) {
  return request<HistoryItem[]>(`/agent/cases/${caseId}/history`, {}, token);
}

// Tells the other side "… is typing". Failures do not matter.
export function sendTyping(token: string, caseId: number, viewer: 'customer' | 'agent') {
  const path = viewer === 'agent' ? `/agent/cases/${caseId}/typing` : `/cases/${caseId}/typing`;
  return request<unknown>(path, { method: 'POST' }, token).catch(() => {});
}

// ---------- Saved replies (agents) ----------

export type SavedReply = {
  id: number;
  title: string;
  body: string;
  created_by_email: string;
  created_at: string;
};

export function listSavedReplies(token: string) {
  return request<SavedReply[]>('/agent/saved-replies', {}, token);
}

export function addSavedReply(token: string, title: string, body: string) {
  return request<SavedReply[]>(
    '/agent/saved-replies',
    { method: 'POST', body: JSON.stringify({ title, body }) },
    token
  );
}

export function updateSavedReply(token: string, id: number, title: string, body: string) {
  return request<SavedReply[]>(
    `/agent/saved-replies/${id}`,
    { method: 'PUT', body: JSON.stringify({ title, body }) },
    token
  );
}

export function deleteSavedReply(token: string, id: number) {
  return request<SavedReply[]>(`/agent/saved-replies/${id}`, { method: 'DELETE' }, token);
}

// ---------- AI help for agents ----------

export function getCaseSummary(token: string, caseId: number) {
  return request<{ summary: string }>(
    `/agent/cases/${caseId}/summary`,
    { method: 'POST' },
    token
  );
}

export function suggestCaseReply(token: string, caseId: number) {
  return request<{ reply: string; sources: string[] }>(
    `/agent/cases/${caseId}/suggest-reply`,
    { method: 'POST' },
    token
  );
}

// A draft knowledge base article written by the AI from a case. Nothing is
// saved until the agent saves it with addKbArticle.
export type ArticleDraft = {
  title: string;
  content: string;
  keywords: string;
  // Existing articles that may already cover the same problem.
  similar: ArticleSource[];
};

export function draftCaseArticle(token: string, caseId: number) {
  return request<ArticleDraft>(
    `/agent/cases/${caseId}/draft-article`,
    { method: 'POST' },
    token
  );
}

// ---------- Knowledge base articles ----------

// One active article, opened from the Sources under an answer (anyone logged in).
export function getKbArticle(token: string, id: number) {
  return request<{ id: number; title: string; content: string; updated_at: string }>(
    `/kb/articles/${id}`,
    {},
    token
  );
}

// ---------- Knowledge base management (agents) ----------

export type KbArticle = {
  id: number;
  title: string;
  content: string;
  keywords: string;
  is_sample: boolean;
  is_active: boolean;
  updated_at: string;
};

export function listKbArticles(token: string) {
  return request<KbArticle[]>('/agent/kb', {}, token);
}

export function addKbArticle(
  token: string,
  data: { title: string; content: string; keywords: string }
) {
  return request<KbArticle[]>(
    '/agent/kb',
    { method: 'POST', body: JSON.stringify(data) },
    token
  );
}

export function updateKbArticle(
  token: string,
  id: number,
  changes: {
    title?: string;
    content?: string;
    keywords?: string;
    isActive?: boolean;
  }
) {
  return request<KbArticle[]>(
    `/agent/kb/${id}`,
    { method: 'PATCH', body: JSON.stringify(changes) },
    token
  );
}
// ---------- Feedback ----------

// Thumbs up (1) or down (-1) on an assistant answer; null takes it back.
export function setMessageFeedback(
  token: string,
  messageId: number,
  rating: 1 | -1 | null
) {
  return request<{ rating: 1 | -1 | null }>(
    `/messages/${messageId}/feedback`,
    { method: 'PUT', body: JSON.stringify({ rating }) },
    token
  );
}

// Rate a resolved case. Returns the customer's updated case list.
export function rateCase(
  token: string,
  caseId: number,
  rating: number,
  comment: string
) {
  return request<MyCase[]>(
    `/cases/${caseId}/rating`,
    { method: 'POST', body: JSON.stringify({ rating, comment }) },
    token
  );
}

// ---------- Knowledge gaps (agents) ----------

export type KnowledgeGap = {
  id: number;
  question: string;
  search_query: string;
  created_at: string;
};

export function listKnowledgeGaps(token: string) {
  return request<KnowledgeGap[]>('/agent/kb/gaps', {}, token);
}

export function resolveKnowledgeGap(token: string, gapId: number) {
  return request<KnowledgeGap[]>(
    `/agent/kb/gaps/${gapId}/resolve`,
    { method: 'POST' },
    token
  );
}

// ---------- Insights: supervisor dashboard (agents) ----------

export type Insights = {
  days: number;
  totalCases: number;
  byStatus: Partial<Record<CaseStatus, number>>;
  bySeverity: Partial<Record<CaseSeverity, number>>;
  perDay: { day: string; count: number }[];
  firstReply: { averageSeconds: number | null; replied: number; waiting: number };
  answerFeedback: { up: number; down: number };
  caseRatings: { average: number | null; count: number };
  openKnowledgeGaps: number;
};

export function getInsights(token: string, days: number) {
  // Days are counted in the viewer's own time zone.
  const tz = -new Date().getTimezoneOffset();
  return request<Insights>(`/agent/insights?days=${days}&tz=${tz}`, {}, token);
}

// ---------- Possible duplicate cases ----------

export type SimilarCase = {
  id: number;
  title: string;
  status: CaseStatus;
  created_at: string;
};

// The customer's open cases that look like the one they are about to submit.
export function findSimilarCases(token: string, title: string, description: string) {
  return request<SimilarCase[]>(
    '/cases/similar',
    { method: 'POST', body: JSON.stringify({ title, description }) },
    token
  );
}

// ---------- Renaming a chat ----------

export function renameConversation(token: string, conversationId: number, title: string) {
  return request<Conversation[]>(
    `/conversations/${conversationId}`,
    { method: 'PATCH', body: JSON.stringify({ title }) },
    token
  );
}

// ---------- Agent skills ----------

export type TeamMember = {
  id: number;
  email: string;
  categories: CaseCategory[];
  openCases: number;
};

export type Skills = { mine: CaseCategory[]; team: TeamMember[] };

export function getSkills(token: string) {
  return request<Skills>('/agent/skills', {}, token);
}

export function setSkills(token: string, categories: CaseCategory[]) {
  return request<Skills>(
    '/agent/skills',
    { method: 'PUT', body: JSON.stringify({ categories }) },
    token
  );
}

// ---------- Agent email settings ----------

export type EmailSettings = {
  caseAssigned: boolean;
  customerReply: boolean;
  urgentUnassigned: boolean;
};

export function getEmailSettings(token: string) {
  return request<EmailSettings>('/agent/email-settings', {}, token);
}

export function setEmailSettings(token: string, settings: EmailSettings) {
  return request<EmailSettings>(
    '/agent/email-settings',
    { method: 'PUT', body: JSON.stringify(settings) },
    token
  );
}
