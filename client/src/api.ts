import type { CaseCategory } from './categories';

const API_URL = import.meta.env.VITE_API_URL as string;

export type Conversation = { id: number; title: string; created_at: string };
export type Message = {
  role: 'user' | 'assistant';
  content: string;
  // Saved answers have an id; the customer's thumbs up (1) or down (-1).
  id?: number;
  feedback?: 1 | -1 | null;
};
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
  | { type: 'done'; reply: string; messageId: number; caseForm?: CaseDraft }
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

export function listAgentCases(
  token: string,
  filter: {
    status?: string;
    severity?: string;
    category?: string;
    // 'me' = assigned to me, 'unassigned' = nobody's yet
    assignee?: string;
    // Words to look for; '#17' finds case 17.
    q?: string;
    // '1d', '7d' or '30d': created within the last day, week or month.
    created?: string;
  }
) {
  const params = new URLSearchParams();
  if (filter.status) params.set('status', filter.status);
  if (filter.severity) params.set('severity', filter.severity);
  if (filter.category) params.set('category', filter.category);
  if (filter.assignee) params.set('assignee', filter.assignee);
  if (filter.q) params.set('q', filter.q);
  if (filter.created) params.set('created', filter.created);
  const query = params.toString();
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

export function listAgentUsers(token: string) {
  return request<AgentUser[]>('/agent/agents', {}, token);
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
};

export function listMyCases(token: string) {
  return request<MyCase[]>('/cases', {}, token);
}

// ---------- Case messages (customer <-> agent) ----------

export type CaseMessage = {
  id: number;
  sender_role: 'customer' | 'agent';
  body: string;
  created_at: string;
  sender_email: string;
};

// Customer side: only works for the customer's own cases.
export function listCaseMessages(token: string, caseId: number) {
  return request<CaseMessage[]>(`/cases/${caseId}/messages`, {}, token);
}

export function sendCaseMessage(token: string, caseId: number, body: string) {
  return request<CaseMessage[]>(
    `/cases/${caseId}/messages`,
    { method: 'POST', body: JSON.stringify({ body }) },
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
  body: string
) {
  return request<CaseMessage[]>(
    `/agent/cases/${caseId}/messages`,
    { method: 'POST', body: JSON.stringify({ body }) },
    token
  );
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
