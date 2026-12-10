import { Groq } from 'groq-sdk';
import dotenv from 'dotenv';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import {
  SYSTEM_PROMPT,
  VOICE_MODE_PROMPT,
  TRIMMED_HISTORY_NOTE,
  CHAT_SUMMARY_NOTE,
} from './knowledge.js';
import { getPool } from './db.js';
import { authRouter } from './auth.js';
import { requireAuth, requireAgent } from './middleware.js';
import {
  createConversation,
  conversationBelongsToUser,
  getMessages,
  getRecentMessages,
  trimHistory,
  HISTORY_MAX_MESSAGES,
  getChatMemory,
  saveChatMemory,
  getMessagesAfter,
  planHistory,
  chatSummaryMessages,
  addMessage,
  listConversations,
  deleteConversation,
  renameConversation,
  type ChatMessage,
} from './chats.js';
import {
  listCasesForUser,
  createCase,
  parseNewCase,
  isCategory,
  markCaseRead,
  markCaseReadByAgent,
  setCaseCategory,
  findSimilarOpenCases,
  getAgentSkills,
  setAgentSkills,
  listTeamSkills,
  getAgentEmailSettings,
  setAgentEmailSettings,
  getCaseAssignee,
  caseFormReason,
  CASE_FORM_TOOL,
  CASE_STATUSES,
  listAllCases,
  type CaseFilter,
  getCaseDetail,
  setCaseStatus,
  assignCase,
    listAgents,
  listCaseNotes,
  addCaseNote,
} from './cases.js';
import {
  searchKnowledge,
  SEARCH_KNOWLEDGE_TOOL,
  listAllArticles,
  addArticle,
  updateArticle,
  getActiveArticle,
  extractSources,
  type SourceRef,
} from './kb.js';
import { getUserProfile } from './users.js';
import { retryDueEmails } from './notify.js';
import { checkInbox, inboundSettings } from './inbound.js';
import { inboundAddress } from './replyAddress.js';
import {
  openLiveStream,
  announceCaseChange,
  announceNotesChange,
  announceTyping,
  announceViewers,
} from './live.js';
import { CasePresence } from './presence.js';
import { addCaseTag, listTagsInUse, setCaseTags, TagsNotReadyError, tagsEventDetail } from './tags.js';
import {
  setMessageFeedback,
  rateCase,
  recordKnowledgeGap,
  listOpenKnowledgeGaps,
  resolveKnowledgeGap,
} from './feedback.js';
import { getInsights } from './insights.js';
import {
  notifyAgentReply,
  notifyCaseAssigned,
  notifyCaseStatusChanged,
  notifyCaseMerged,
  notifyCustomerReply,
  notifyUrgentUnassigned,
} from './notify.js';
import {
  encodeEvent,
  mergeToolCallDeltas,
  type ChatStreamEvent,
  type CollectedToolCall,
} from './streaming.js';
import {
  loadCaseForAi,
  findArticlesForCase,
  summaryMessages,
  replyMessages,
  articleDraftMessages,
  parseArticleDraft,
} from './agentAssist.js';
import {
  getCaseOwnerAndStatus,
  listCaseMessages,
  addCaseMessage,
  forCustomer,
} from './caseMessages.js';
import {
  chatSchema,
  newCaseSchema,
  caseUpdateSchema,
  noteSchema,
  idSchema,
  kbArticleSchema,
  kbUpdateSchema,
  messageFeedbackSchema,
  caseRatingSchema,
  insightsQuerySchema,
  similarCasesSchema,
  skillsSchema,
  emailSettingsSchema,
  renameConversationSchema,
  savedReplySchema,
  caseSearchSchema,
  mergeCaseSchema,
  reportTzSchema,
  CREATED_WITHIN_DAYS,
  sendCaseMessageSchema,
  translateReplySchema,
  validationMessage,
  caseTagsSchema,
  bulkCaseSchema,
  normaliseTag,
} from './validation.js';
import {
  MAX_FILES_PER_MESSAGE,
  MAX_FILE_BYTES,
  attachToMessage,
  checkFile,
  countUnsent,
  deleteUnsent,
  downloadHeader,
  getAttachment,
  saveUnsentAttachment,
  unsentBelongTo,
} from './attachments.js';
import { getCaseHistory, logCaseEvent } from './history.js';
import { listMergeCandidates, mergeCases } from './merge.js';
import { buildReportWorkbook, loadReportRows, reportFileName, STATUS_NAMES, CATEGORY_NAMES } from './reports.js';
import {
  translateCustomerMessage,
  translateReply,
  translateUncheckedMessages,
} from './translate.js';
import {
  listSavedReplies,
  addSavedReply,
  updateSavedReply,
  deleteSavedReply,
  isMissingTable,
  MISSING_TABLE_MESSAGE,
} from './savedReplies.js';

// Load environment variables from the .env file
dotenv.config();

// Refuse to start with a missing or weak login-token secret.
const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret || jwtSecret.length < 32) {
  console.error(
    'JWT_SECRET is missing or too short (use at least 32 random characters). Server not started.'
  );
  process.exit(1);
}

// Initialize the client. It automatically looks for process.env.GROQ_API_KEY
const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
const MODEL = 'openai/gpt-oss-120b';

// The longest reply a customer-agent case message can have (see validation.ts).
const MAX_CASE_MESSAGE = 2000;

const app = express();
app.use(helmet());
// Websites allowed to call this API. Set CLIENT_ORIGIN in .env
// (separate several addresses with commas).
const allowedOrigins = (process.env.CLIENT_ORIGIN ?? 'http://localhost:5173')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);
app.use(cors({ origin: allowedOrigins }));
app.use(express.json());

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many failed login attempts. Please try again in 15 minutes.' },
});

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many sign-ups from this address. Please try again later.' },
});

const chatLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 15,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  // Count per logged-in user (requireAuth runs first and sets the user id).
  keyGenerator: (_req, res) => String(res.locals.userId),
  message: { error: 'You are sending messages too quickly. Please wait a moment.' },
});

const caseMessageLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (_req, res) => String(res.locals.userId),
  message: { error: 'You are sending messages too quickly. Please wait a moment.' },
});

// AI summaries and suggested replies for agents.
const agentAiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (_req, res) => String(res.locals.userId),
  message: { error: 'Too many AI requests. Please wait a moment.' },
});

app.use('/auth/login', loginLimiter);
app.use('/auth/register', registerLimiter);
// Forgot / reset password: a few tries per address, against guessing and
// against flooding someone's inbox.
const passwordResetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many tries. Please wait 15 minutes and try again.' },
});
app.use('/auth/forgot-password', passwordResetLimiter);
app.use('/auth/reset-password', passwordResetLimiter);
app.use('/auth', authRouter);

// Instant updates for the open screens (see live.ts).
app.get('/live', requireAuth, (req, res) => void openLiveStream(req, res));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// Shows the database and login names, so only agents may see it.
app.get('/db-health', requireAuth, requireAgent, async (_req, res) => {
  try {
    const pool = await getPool();
    const result = await pool
      .request()
      .query('SELECT DB_NAME() AS db, SUSER_SNAME() AS login');
    res.json(result.recordset[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Database connection failed' });
  }
});

// What of an existing chat the AI sees: a summary of the older messages (made
// and saved when the chat gets long) plus the recent messages in full. If the
// summary cannot be made, it falls back to the recent messages only, and
// `trimmed` says that older ones were left out.
async function loadChatHistory(
  convId: number
): Promise<{ history: ChatMessage[]; summary: string | null; trimmed: boolean }> {
  const plain = (list: { role: 'user' | 'assistant'; content: string }[]) =>
    list.map(({ role, content }) => ({ role, content }));

  try {
    const memory = await getChatMemory(convId);
    const unsummarised = await getMessagesAfter(convId, memory.uptoId);
    const plan = planHistory(unsummarised);
    let summary = memory.summary;

    if (plan.summarise.length > 0) {
      try {
        const completion = await groq.chat.completions.create({
          model: MODEL,
          messages: chatSummaryMessages(summary, plan.summarise),
        });
        const updated = completion.choices[0]?.message?.content?.trim();
        if (!updated) throw new Error('Empty chat summary');
        summary = updated.slice(0, 4000);
        await saveChatMemory(convId, summary, plan.summarise[plan.summarise.length - 1]!.id);
      } catch (err) {
        console.error('Could not summarise the chat, sending recent messages only:', err);
        const trimmed = trimHistory(plain(unsummarised.slice(-HISTORY_MAX_MESSAGES)));
        return { history: trimmed.messages, summary, trimmed: true };
      }
    }

    const trimmed = trimHistory(plain(plan.recent));
    return { history: trimmed.messages, summary, trimmed: trimmed.trimmed };
  } catch (err) {
    // For example the summary columns are missing (schema.sql not run yet).
    console.error('Chat memory unavailable, sending recent messages only:', err);
    const recent = await getRecentMessages(convId, HISTORY_MAX_MESSAGES + 1);
    const olderExist = recent.length > HISTORY_MAX_MESSAGES;
    const trimmed = trimHistory(olderExist ? recent.slice(1) : recent);
    return { history: trimmed.messages, summary: null, trimmed: olderExist || trimmed.trimmed };
  }
}

app.post('/chat', requireAuth, chatLimiter, async (req, res) => {
    const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: validationMessage(parsed.error) });
    return;
  }
  const { message, conversationId, voice } = parsed.data;

  // Sends one streamed event (see streaming.ts) once the reply has started.
  const send = (event: ChatStreamEvent) => {
    if (!res.writableEnded) res.write(encodeEvent(event));
  };

  try {
    const userId: number = res.locals.userId;

    let convId: number;
    let history: ChatMessage[] = [];
    let historyTrimmed = false;
    let chatSummary: string | null = null;

    if (conversationId === undefined) {
      convId = await createConversation(userId, message.trim().slice(0, 50));
    } else {
      convId = Number(conversationId);
      if (
        !Number.isInteger(convId) ||
        !(await conversationBelongsToUser(convId, userId))
      ) {
        res.status(404).json({ error: 'Conversation not found' });
        return;
      }
      const memory = await loadChatHistory(convId);
      history = memory.history;
      chatSummary = memory.summary;
      historyTrimmed = memory.trimmed;
    }

    await addMessage(convId, 'user', message);

    let systemPrompt = SYSTEM_PROMPT;
    if (chatSummary) {
      systemPrompt += `\n\n## Earlier in this chat\n${CHAT_SUMMARY_NOTE}\n<summary>\n${chatSummary}\n</summary>`;
    }
    if (historyTrimmed) systemPrompt += `\n\n## Long chat\n${TRIMMED_HISTORY_NOTE}`;
    if (voice === true) systemPrompt += `\n\n## Voice mode\n${VOICE_MODE_PROMPT}`;

    const chatMessages: any[] = [
      { role: 'system', content: systemPrompt },
      ...history,
      { role: 'user', content: message },
    ];

    const tools = [SEARCH_KNOWLEDGE_TOOL, CASE_FORM_TOOL];

    let caseForm:
      | { title: string; description: string; severity: string; category: string }
      | undefined;

    // From here on the reply is streamed: one line of JSON per event.
    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    send({ type: 'start', conversationId: convId });

    // Runs one AI step. Text is sent to the browser as it arrives; tool calls
    // are collected and returned.
    async function streamStep(forceForm: boolean) {
      const stream = await groq.chat.completions.create({
        messages: chatMessages,
        model: MODEL,
        tools,
        stream: true,
        ...(forceForm
          ? {
              tool_choice: {
                type: 'function' as const,
                function: { name: 'open_case_form' },
              },
            }
          : {}),
      });
      let content = '';
      const toolCalls: CollectedToolCall[] = [];
      for await (const chunk of stream) {
        const delta = chunk.choices[0]?.delta;
        if (!delta) continue;
        if (delta.content) {
          content += delta.content;
          send({ type: 'delta', text: delta.content });
        }
        if (delta.tool_calls) mergeToolCallDeltas(toolCalls, delta.tool_calls);
      }
      return { content, toolCalls: toolCalls.filter(Boolean) };
    }

    let step = await streamStep(false);

    // The AI may use tools several times (for example search, then show the form).
    let forceForm = false;

    // Puts the customer's question on the knowledge gaps list, at most once
    // per message. Agents trying the assistant are not counted.
    let gapRecorded = false;
    let lastSearch = '';
    // Every article the searches returned, for the "Sources" under the answer.
    const foundArticles: SourceRef[] = [];
    async function noteKnowledgeGap() {
      if (gapRecorded) return;
      gapRecorded = true;
      const profile = await getUserProfile(userId);
      if (profile?.role !== 'agent') {
        await recordKnowledgeGap(convId, message, lastSearch);
      }
    }
    for (let round = 0; round < 4; round++) {
      const toolCalls = step.toolCalls;
      if (toolCalls.length === 0) break;

      // Any text before a tool call was only a lead-in; the real answer follows.
      if (step.content) send({ type: 'reset' });

      chatMessages.push({
        role: 'assistant',
        content: step.content,
        tool_calls: toolCalls,
      });

      for (const call of toolCalls) {
        let result: object;

        if (call.function.name === 'search_knowledge') {
          let query = '';
          try {
            query = String(JSON.parse(call.function.arguments).query ?? '');
          } catch {
            query = '';
          }
          lastSearch = query;
          const articles = await searchKnowledge(query);
          for (const a of articles) {
            if (!foundArticles.some((f) => f.id === a.id)) {
              foundArticles.push({ id: a.id, title: a.title });
            }
          }
          // Nothing matched: the next AI step must show the case form, and
          // the question is a knowledge gap.
          if (articles.length === 0 && !caseForm) forceForm = true;
          if (articles.length === 0) await noteKnowledgeGap();
          result =
            articles.length > 0
              ? {
                  found: true,
                  articles: articles.map((a) => ({
                    title: a.title,
                    content: a.content,
                  })),
                }
              : {
                  found: false,
                  note: 'No matching article. Tell the customer you are not sure and show the case form.',
                };
        } else if (call.function.name === 'open_case_form') {
          const draft = parseNewCase(call.function.arguments, convId);
          // The keyword search can return loosely related articles; the AI
          // says when none of them actually covered the question.
          if (caseFormReason(call.function.arguments) === 'not_in_knowledge_base') {
            await noteKnowledgeGap();
          }
          if (draft) {
            caseForm = {
              title: draft.title,
              description: draft.description,
              severity: draft.severity,
              category: draft.category,
            };
            result = {
              ok: true,
              note: 'The case form is now shown to the customer. Tell them to check the details and press Submit. The case is NOT opened until they submit it.',
            };
          } else {
            result = { ok: false, error: 'Invalid case details' };
          }
        } else {
          result = { ok: false, error: 'Unknown tool' };
        }

        chatMessages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(result),
        });
      }

      step = await streamStep(forceForm);
      forceForm = false;
    }

    const answer =
      step.content ||
      'Sorry, I could not answer that. Please try again, or use the Open a case button.';

    // The "Source:" line becomes links under the answer. Voice answers have
    // no such line, so they list the articles found (unless a case form was
    // shown instead of an answer).
    const extracted = extractSources(answer, foundArticles);
    const reply = extracted.text;
    const sources =
      extracted.sources.length > 0
        ? extracted.sources
        : voice === true && !caseForm
          ? foundArticles.slice(0, 3)
          : [];

    const messageId = await addMessage(convId, 'assistant', reply, sources);
    send({ type: 'done', reply, messageId, sources, caseForm });
    res.end();
  } catch (err) {
    console.error(err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to get response from Groq' });
      return;
    }
    // The reply had already started: tell the browser in the stream.
    send({
      type: 'error',
      error: 'Sorry, something went wrong while answering. Please try again.',
    });
    res.end();
  }
});

app.get('/me', requireAuth, async (_req, res) => {
  try {
    const user = await getUserProfile(res.locals.userId);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    res.json(user);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load user' });
  }
});

app.get('/conversations', requireAuth, async (_req, res) => {
  try {
    const conversations = await listConversations(res.locals.userId);
    res.json(conversations);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load conversations' });
  }
});

app.get('/conversations/:id/messages', requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (
      !Number.isInteger(id) ||
      !(await conversationBelongsToUser(id, res.locals.userId))
    ) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    res.json(await getMessages(id));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load messages' });
  }
});

app.delete('/conversations/:id', requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (
      !Number.isInteger(id) ||
      !(await conversationBelongsToUser(id, res.locals.userId))
    ) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    await deleteConversation(id, res.locals.userId);
    res.status(204).end();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete conversation' });
  }
});

app.get('/cases', requireAuth, async (_req, res) => {
  try {
    res.json(await listCasesForUser(res.locals.userId));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load cases' });
  }
});

app.post('/cases', requireAuth, async (req, res) => {
    const parsed = newCaseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: validationMessage(parsed.error) });
    return;
  }
  const newCase = parsed.data;

  try {
    const userId: number = res.locals.userId;
    // Cases are raised by customers. Agents work them; they do not open them.
    const profile = await getUserProfile(userId);
    if (profile?.role === 'agent') {
      res.status(403).json({
        error: 'Agents cannot open cases. Cases are opened by customers.',
      });
      return;
    }
    if (
      newCase.conversationId !== undefined &&
      !(await conversationBelongsToUser(newCase.conversationId, userId))
    ) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    const created = await createCase(userId, newCase);
    res.status(201).json({ caseNumber: created.id });
    void announceCaseChange(created.id);

    // Automatic assignment goes in the case history (no person did it).
    if (created.assignedTo !== null) {
      void getCaseDetail(created.id)
        .then((d) => logCaseEvent(created.id, null, 'assigned', d?.case.assigned_email ?? null))
        .catch(() => {});
    }

    // Emails go out in the background, after the customer has their answer.
    if (created.assignedTo !== null) {
      notifyCaseAssigned(created.id);
    } else if (newCase.severity === 'urgent') {
      notifyUrgentUnassigned(created.id);
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create case' });
  }
});

// Before submitting a case: the customer's open cases that look like it.
app.post('/cases/similar', requireAuth, async (req, res) => {
  const parsed = similarCasesSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: validationMessage(parsed.error) });
    return;
  }
  try {
    res.json(
      await findSimilarOpenCases(
        res.locals.userId,
        parsed.data.title,
        parsed.data.description
      )
    );
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to check for similar cases' });
  }
});

// Renames one of the customer's own chats.
app.patch('/conversations/:id', requireAuth, async (req, res) => {
  const idResult = idSchema.safeParse(req.params.id);
  if (!idResult.success) {
    res.status(404).json({ error: 'Conversation not found' });
    return;
  }
  const parsed = renameConversationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: validationMessage(parsed.error) });
    return;
  }
  try {
    const renamed = await renameConversation(
      idResult.data,
      res.locals.userId,
      parsed.data.title
    );
    if (!renamed) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    res.json(await listConversations(res.locals.userId));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to rename conversation' });
  }
});

// ---------- Customer: feedback ----------

const feedbackLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (_req, res) => String(res.locals.userId),
  message: { error: 'Too many requests. Please wait a moment.' },
});

// Thumbs up or down on one of the assistant's answers (null takes it back).
app.put(
  '/messages/:id/feedback',
  requireAuth,
  feedbackLimiter,
  async (req, res) => {
    const idResult = idSchema.safeParse(req.params.id);
    if (!idResult.success) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }
    const parsed = messageFeedbackSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: validationMessage(parsed.error) });
      return;
    }
    try {
      const saved = await setMessageFeedback(
        idResult.data,
        res.locals.userId,
        parsed.data.rating
      );
      if (!saved) {
        res.status(404).json({ error: 'Message not found' });
        return;
      }
      res.json({ rating: parsed.data.rating });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Failed to save feedback' });
    }
  }
);

// The customer rates their own case once it is resolved or closed.
app.post('/cases/:id/rating', requireAuth, feedbackLimiter, async (req, res) => {
  const idResult = idSchema.safeParse(req.params.id);
  if (!idResult.success) {
    res.status(404).json({ error: 'Case not found' });
    return;
  }
  const parsed = caseRatingSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: validationMessage(parsed.error) });
    return;
  }
  try {
    const result = await rateCase(
      idResult.data,
      res.locals.userId,
      parsed.data.rating,
      parsed.data.comment
    );
    if (result === 'not_found') {
      res.status(404).json({ error: 'Case not found' });
      return;
    }
    if (result === 'not_finished') {
      res.status(409).json({ error: 'You can rate a case once it is resolved.' });
      return;
    }
    if (result === 'already_rated') {
      res.status(409).json({ error: 'You have already rated this case. Thank you!' });
      return;
    }
    res.status(201).json(await listCasesForUser(res.locals.userId));
    void logCaseEvent(idResult.data, res.locals.userId, 'rated', String(parsed.data.rating));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to save rating' });
  }
});

// ---------- Customer: messages on one of their own cases ----------

app.get('/cases/:id/messages', requireAuth, async (req, res) => {
  const idResult = idSchema.safeParse(req.params.id);
  if (!idResult.success) {
    res.status(404).json({ error: 'Case not found' });
    return;
  }
  try {
    const info = await getCaseOwnerAndStatus(idResult.data);
    if (!info || info.userId !== res.locals.userId) {
      res.status(404).json({ error: 'Case not found' });
      return;
    }
    const messages = await listCaseMessages(idResult.data);
    // The customer is looking at the messages now, so the agent's replies
    // are no longer new (this clears the badge on My cases).
    await markCaseRead(idResult.data, res.locals.userId);
    res.json(forCustomer(messages));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load messages' });
  }
});

app.post(
  '/cases/:id/messages',
  requireAuth,
  caseMessageLimiter,
  async (req, res) => {
    const idResult = idSchema.safeParse(req.params.id);
    if (!idResult.success) {
      res.status(404).json({ error: 'Case not found' });
      return;
    }
    const parsed = sendCaseMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: validationMessage(parsed.error) });
      return;
    }
    const { body, attachmentIds } = parsed.data;
    try {
      const info = await getCaseOwnerAndStatus(idResult.data);
      if (!info || info.userId !== res.locals.userId) {
        res.status(404).json({ error: 'Case not found' });
        return;
      }
      if (info.status === 'closed') {
        res.status(409).json({
          error: 'This case is closed. Please open a new case if you need more help.',
        });
        return;
      }
      if (!(await unsentBelongTo(attachmentIds, idResult.data, res.locals.userId))) {
        res.status(400).json({ error: 'A file could not be found. Please attach it again.' });
        return;
      }
      const messageId = await addCaseMessage(
        idResult.data,
        res.locals.userId,
        'customer',
        body
      );
      if (messageId !== null) {
        await attachToMessage(attachmentIds, messageId, idResult.data, res.locals.userId);
        // Agents get an English version if it is in another language.
        translateCustomerMessage(messageId, idResult.data, body);
      }
      // Without agents' email addresses, like GET /cases/:id/messages.
      res.status(201).json(forCustomer(await listCaseMessages(idResult.data)));
      void announceCaseChange(idResult.data);
      // Tell the assigned agent (at most one email per case every 10 minutes).
      notifyCustomerReply(idResult.data);
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Failed to send message' });
    }
  }
);

// ---------- Agent routes: logged in AND role = agent ----------

const SEVERITY_VALUES = ['low', 'medium', 'high', 'urgent'];

// Reads the case list filters from the address (?status=open&q=...).
// Used by the case list and the spreadsheet export.
function caseFilterFromQuery(
  query: express.Request['query'],
  userId: number
): { filter: CaseFilter; description: string } | { error: string } {
  const status =
    typeof query.status === 'string' && query.status !== '' ? query.status : undefined;
  const severity =
    typeof query.severity === 'string' && query.severity !== '' ? query.severity : undefined;
  const category =
    typeof query.category === 'string' && query.category !== '' ? query.category : undefined;
  // "me" = cases assigned to the agent asking; "unassigned" = nobody's yet.
  const assigneeParam = typeof query.assignee === 'string' ? query.assignee : '';
  const tagParam = typeof query.tag === 'string' ? query.tag : '';
  const tag = tagParam ? normaliseTag(tagParam) : undefined;

  const search = caseSearchSchema.safeParse({
    q: typeof query.q === 'string' ? query.q : undefined,
    created: typeof query.created === 'string' ? query.created : undefined,
  });

  if (
    (status && !CASE_STATUSES.includes(status)) ||
    (severity && !SEVERITY_VALUES.includes(severity)) ||
    (category && !isCategory(category)) ||
    !['', 'me', 'unassigned'].includes(assigneeParam) ||
    tag === null
  ) {
    return { error: 'Invalid filter' };
  }
  if (!search.success) return { error: validationMessage(search.error) };
  const created = search.data.created;
  const assignee =
    assigneeParam === 'me'
      ? userId
      : assigneeParam === 'unassigned'
        ? ('unassigned' as const)
        : undefined;

  // In words, for the top of the spreadsheet.
  const parts = [
    status && `Status: ${STATUS_NAMES[status] ?? status}`,
    severity && `Severity: ${severity}`,
    category && `Category: ${CATEGORY_NAMES[category] ?? category}`,
    assigneeParam === 'me' && 'Assigned to me',
    assigneeParam === 'unassigned' && 'Unassigned',
    created && `Opened in the last ${CREATED_WITHIN_DAYS[created]} ${CREATED_WITHIN_DAYS[created] === 1 ? 'day' : 'days'}`,
    tag && `Tag: ${tag}`,
    search.data.q && `Search: "${search.data.q}"`,
  ].filter(Boolean);

  return {
    filter: {
      status,
      severity,
      category,
      assignee,
      search: search.data.q,
      createdWithinDays: created ? CREATED_WITHIN_DAYS[created] : undefined,
      tag: tag ?? undefined,
    },
    description: parts.length > 0 ? parts.join(' · ') : 'None (all cases)',
  };
}

app.get('/agent/cases', requireAuth, requireAgent, async (req, res) => {
  const parsed = caseFilterFromQuery(req.query, res.locals.userId as number);
  if ('error' in parsed) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  try {
    res.json(await listAllCases(parsed.filter));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load cases' });
  }
});

app.get('/agent/agents', requireAuth, requireAgent, async (_req, res) => {
  try {
    res.json(await listAgents());
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load agents' });
  }
});

// ---------- Agent: spreadsheet report ----------

const reportLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (_req, res) => String(res.locals.userId),
  message: { error: 'Too many downloads. Please wait a moment.' },
});

// The cases matching the list's filters, as an Excel file.
app.get('/agent/reports/cases.xlsx', requireAuth, requireAgent, reportLimiter, async (req, res) => {
  const parsed = caseFilterFromQuery(req.query, res.locals.userId as number);
  if ('error' in parsed) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const tz = reportTzSchema.parse(req.query.tz);
  try {
    const now = new Date();
    const file = await buildReportWorkbook(await loadReportRows(parsed.filter), {
      filters: parsed.description,
      tzOffsetMinutes: tz,
      now,
    });
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${reportFileName(now, tz)}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(file);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not make the report' });
  }
});

// ---------- Agent: merging duplicate cases ----------

// The same customer's other cases, likely duplicates first.
app.get('/agent/cases/:id/merge-candidates', requireAuth, requireAgent, async (req, res) => {
  const idResult = idSchema.safeParse(req.params.id);
  if (!idResult.success) {
    res.status(404).json({ error: 'Case not found' });
    return;
  }
  try {
    const candidates = await listMergeCandidates(idResult.data);
    if (!candidates) {
      res.status(404).json({ error: 'Case not found' });
      return;
    }
    res.json(candidates);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load the cases' });
  }
});

// Moves everything from this case into another case and closes this one.
app.post('/agent/cases/:id/merge', requireAuth, requireAgent, async (req, res) => {
  const idResult = idSchema.safeParse(req.params.id);
  if (!idResult.success) {
    res.status(404).json({ error: 'Case not found' });
    return;
  }
  const parsed = mergeCaseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: validationMessage(parsed.error) });
    return;
  }
  const source = idResult.data;
  const target = parsed.data.into;
  try {
    const result = await mergeCases(source, target, res.locals.userId as number);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ mergedInto: target, ...result });
    void announceCaseChange(source);
    void announceCaseChange(target);
    announceNotesChange(target);
    notifyCaseMerged(source, target);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not merge the cases' });
  }
});

app.get('/agent/cases/:id', requireAuth, requireAgent, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(404).json({ error: 'Case not found' });
    return;
  }
  try {
    const detail = await getCaseDetail(id);
    if (!detail) {
      res.status(404).json({ error: 'Case not found' });
      return;
    }
    res.json(detail);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load case' });
  }
});

type CaseChanges = {
  status?: (typeof CASE_STATUSES)[number];
  assignedTo?: number | null;
  category?: Parameters<typeof setCaseCategory>[1];
};

type CaseChangeResult =
  | { ok: true; detail: Awaited<ReturnType<typeof getCaseDetail>> }
  | { ok: false; status: number; error: string };

// Changes one case's status, category and/or agent, and does everything that
// goes with it: live update, case history and emails. Used by the case screen
// and by bulk actions on the dashboard.
async function applyCaseChanges(
  id: number,
  changes: CaseChanges,
  actor: number
): Promise<CaseChangeResult> {
  const { status, assignedTo, category } = changes;
  // A merged duplicate stays closed: its messages are in the main case.
  const current = await getCaseDetail(id);
  if (!current) return { ok: false, status: 404, error: 'Case not found' };
  if (current.case.merged_into) {
    return {
      ok: false,
      status: 409,
      error: `This case was merged into case #${current.case.merged_into}. Make changes there.`,
    };
  }
  // Remembered so the customer is only emailed when the status really changes.
  const previousStatus =
    status !== undefined ? (await getCaseOwnerAndStatus(id))?.status : undefined;
  // For the case history.
  const previousCategory = category !== undefined ? current.case.category : undefined;
  if (status !== undefined && !(await setCaseStatus(id, status))) {
    return { ok: false, status: 404, error: 'Case not found' };
  }
  if (category !== undefined && !(await setCaseCategory(id, category))) {
    return { ok: false, status: 404, error: 'Case not found' };
  }
  const previousAssignee = assignedTo !== undefined ? await getCaseAssignee(id) : undefined;
  if (assignedTo !== undefined && !(await assignCase(id, assignedTo))) {
    return { ok: false, status: 400, error: 'Case not found, or that user is not an agent' };
  }
  const updated = await getCaseDetail(id);
  void announceCaseChange(id);

  // Case history: only what really changed.
  if (status !== undefined && previousStatus !== undefined && status !== previousStatus) {
    void logCaseEvent(id, actor, 'status', `${previousStatus}>${status}`);
  }
  if (category !== undefined && previousCategory !== undefined && category !== previousCategory) {
    void logCaseEvent(id, actor, 'category', `${previousCategory}>${category}`);
  }
  if (assignedTo !== undefined && assignedTo !== previousAssignee) {
    void logCaseEvent(id, actor, 'assigned', updated?.case.assigned_email ?? null);
  }

  // Email the new assignee, unless they assigned the case to themselves
  // or it was already theirs.
  if (assignedTo != null && assignedTo !== actor && assignedTo !== previousAssignee) {
    notifyCaseAssigned(id);
  }
  if (status !== undefined && previousStatus !== undefined && status !== previousStatus) {
    notifyCaseStatusChanged(id);
  }
  return { ok: true, detail: updated };
}

app.patch('/agent/cases/:id', requireAuth, requireAgent, async (req, res) => {
  const idResult = idSchema.safeParse(req.params.id);
  if (!idResult.success) {
    res.status(404).json({ error: 'Case not found' });
    return;
  }
  const parsed = caseUpdateSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: validationMessage(parsed.error) });
    return;
  }
  try {
    const result = await applyCaseChanges(idResult.data, parsed.data, res.locals.userId as number);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result.detail);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update case' });
  }
});

// ---------- Agent: bulk actions on many cases at once ----------

const bulkLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (_req, res) => String(res.locals.userId),
  message: { error: 'Too many changes at once. Please wait a moment.' },
});

// Changes the status, agent and/or adds a tag on each picked case. Each case
// is changed on its own, exactly as on the case screen (history, emails), so
// one case that cannot be changed (e.g. merged) does not stop the others.
app.post('/agent/cases/bulk', requireAuth, requireAgent, bulkLimiter, async (req, res) => {
  const parsed = bulkCaseSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: validationMessage(parsed.error) });
    return;
  }
  const { ids, status, assignedTo, addTag } = parsed.data;
  const actor = res.locals.userId as number;
  try {
    // Check the agent once, instead of failing on every case.
    if (assignedTo != null && !(await listAgents()).some((a: { id: number }) => a.id === assignedTo)) {
      res.status(400).json({ error: 'That user is not an agent.' });
      return;
    }
    const updated: number[] = [];
    const skipped: { id: number; reason: string }[] = [];
    for (const id of ids) {
      try {
        if (status !== undefined || assignedTo !== undefined) {
          const result = await applyCaseChanges(id, { status, assignedTo }, actor);
          if (!result.ok) {
            skipped.push({ id, reason: result.error });
            continue;
          }
        }
        if (addTag !== undefined) {
          const tagged = await addCaseTag(id, addTag);
          if (tagged === null) {
            skipped.push({ id, reason: 'Case not found' });
            continue;
          }
          if ('full' in tagged) {
            skipped.push({ id, reason: 'This case already has the most tags allowed.' });
            continue;
          }
          if (tagged.after.length !== tagged.before.length) {
            void logCaseEvent(id, actor, 'tags', tagsEventDetail(tagged.after));
            void announceCaseChange(id);
          }
        }
        updated.push(id);
      } catch (err) {
        if (err instanceof TagsNotReadyError) throw err;
        console.error(err);
        skipped.push({ id, reason: 'Could not change this case.' });
      }
    }
    res.json({ updated, skipped });
  } catch (err) {
    if (err instanceof TagsNotReadyError) {
      res.status(503).json({ error: err.message });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'Could not change the cases' });
  }
});

// ---------- Agent: case tags ----------

// Every tag in use, for the filter and for suggestions.
app.get('/agent/tags', requireAuth, requireAgent, async (_req, res) => {
  try {
    res.json(await listTagsInUse());
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load the tags' });
  }
});

// Replaces a case's tags with the given list.
app.put('/agent/cases/:id/tags', requireAuth, requireAgent, async (req, res) => {
  const idResult = idSchema.safeParse(req.params.id);
  if (!idResult.success) {
    res.status(404).json({ error: 'Case not found' });
    return;
  }
  const parsed = caseTagsSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: validationMessage(parsed.error) });
    return;
  }
  const id = idResult.data;
  try {
    const result = await setCaseTags(id, parsed.data.tags);
    if (!result) {
      res.status(404).json({ error: 'Case not found' });
      return;
    }
    res.json({ tags: result.after });
    if (result.before.join(',') !== result.after.join(',')) {
      void logCaseEvent(id, res.locals.userId as number, 'tags', tagsEventDetail(result.after));
      void announceCaseChange(id);
    }
  } catch (err) {
    if (err instanceof TagsNotReadyError) {
      res.status(503).json({ error: err.message });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'Could not save the tags' });
  }
});

// ---------- Agent: who else has this case open ----------

const presence = new CasePresence();

const viewingLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (_req, res) => String(res.locals.userId),
  message: { error: 'Too many requests.' },
});

// The case screen sends this every 15 seconds while it is open, and gets back
// the other agents who have it open.
app.post('/agent/cases/:id/viewing', requireAuth, requireAgent, viewingLimiter, async (req, res) => {
  const idResult = idSchema.safeParse(req.params.id);
  if (!idResult.success) {
    res.status(404).json({ error: 'Case not found' });
    return;
  }
  const caseId = idResult.data;
  const userId = res.locals.userId as number;
  try {
    const me = await getUserProfile(userId);
    if (!me) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const now = Date.now();
    if (presence.see(caseId, userId, me.email, now)) announceViewers(caseId);
    res.json({
      viewers: presence
        .viewers(caseId, now)
        .filter((v) => v.userId !== userId)
        .map((v) => v.email),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed' });
  }
});

// The agent closed the case screen.
app.delete('/agent/cases/:id/viewing', requireAuth, requireAgent, viewingLimiter, (req, res) => {
  const idResult = idSchema.safeParse(req.params.id);
  if (!idResult.success) {
    res.status(404).json({ error: 'Case not found' });
    return;
  }
  if (presence.leave(idResult.data, res.locals.userId as number)) announceViewers(idResult.data);
  res.status(204).end();
});

// Agents whose screen stopped checking in (closed tab, lost connection).
setInterval(() => {
  for (const caseId of presence.expire(Date.now())) announceViewers(caseId);
}, 10 * 1000).unref();

app.get(
  '/agent/cases/:id/notes',
  requireAuth,
  requireAgent,
  async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(404).json({ error: 'Case not found' });
      return;
    }
    try {
      res.json(await listCaseNotes(id));
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Failed to load notes' });
    }
  }
);

app.post(
  '/agent/cases/:id/notes',
  requireAuth,
  requireAgent,
  async (req, res) => {
    const idResult = idSchema.safeParse(req.params.id);
    if (!idResult.success) {
      res.status(404).json({ error: 'Case not found' });
      return;
    }
    const parsed = noteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: validationMessage(parsed.error) });
      return;
    }
    try {
      const saved = await addCaseNote(
        idResult.data,
        res.locals.userId,
        parsed.data.note
      );
      if (!saved) {
        res.status(404).json({ error: 'Case not found' });
        return;
      }
      res.status(201).json(await listCaseNotes(idResult.data));
      // Other agents with this case open see the note at once.
      announceNotesChange(idResult.data);
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Failed to save note' });
    }
  }
);

// ---------- Files attached to case messages ----------

// Who may see a case's files: every agent, and the customer who owns it.
async function mayUseCase(
  userId: number,
  caseId: number
): Promise<{ allowed: boolean; status?: string; isAgent: boolean }> {
  const [info, profile] = await Promise.all([
    getCaseOwnerAndStatus(caseId),
    getUserProfile(userId),
  ]);
  const isAgent = profile?.role === 'agent';
  if (!info) return { allowed: false, isAgent };
  return { allowed: isAgent || info.userId === userId, status: info.status, isAgent };
}

const uploadLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (_req, res) => String(res.locals.userId),
  message: { error: 'Too many files at once. Please wait a moment.' },
});

// Uploads one file (the request body is the file itself; its name is in the
// X-File-Name header). It is sent later, with a message.
app.post(
  '/cases/:id/attachments',
  requireAuth,
  uploadLimiter,
  express.raw({ type: () => true, limit: MAX_FILE_BYTES + 1024 }),
  async (req, res) => {
    const idResult = idSchema.safeParse(req.params.id);
    if (!idResult.success) {
      res.status(404).json({ error: 'Case not found' });
      return;
    }
    const caseId = idResult.data;
    const userId = res.locals.userId as number;
    let name = '';
    try {
      name = decodeURIComponent(String(req.headers['x-file-name'] ?? ''));
    } catch {
      name = '';
    }
    const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const check = checkFile(name, data);
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }
    try {
      const access = await mayUseCase(userId, caseId);
      if (!access.allowed) {
        res.status(404).json({ error: 'Case not found' });
        return;
      }
      if (access.status === 'closed') {
        res.status(409).json({ error: 'This case is closed, so files cannot be added.' });
        return;
      }
      if ((await countUnsent(caseId, userId)) >= MAX_FILES_PER_MESSAGE) {
        res.status(400).json({ error: `Up to ${MAX_FILES_PER_MESSAGE} files can be sent at once.` });
        return;
      }
      res
        .status(201)
        .json(await saveUnsentAttachment(caseId, userId, check.fileName, check.contentType, data));
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Could not upload the file' });
    }
  }
);

// Removes a file that was uploaded but not sent yet.
app.delete('/attachments/:id', requireAuth, async (req, res) => {
  const idResult = idSchema.safeParse(req.params.id);
  if (!idResult.success) {
    res.status(404).json({ error: 'File not found' });
    return;
  }
  try {
    if (!(await deleteUnsent(idResult.data, res.locals.userId))) {
      res.status(404).json({ error: 'File not found' });
      return;
    }
    res.status(204).end();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not remove the file' });
  }
});

// Downloads a file. Always as a download (never shown as a web page), so a
// file cannot run anything in the website.
app.get('/attachments/:id', requireAuth, async (req, res) => {
  const idResult = idSchema.safeParse(req.params.id);
  if (!idResult.success) {
    res.status(404).json({ error: 'File not found' });
    return;
  }
  const userId = res.locals.userId as number;
  try {
    const file = await getAttachment(idResult.data);
    // Unsent files only for the person who uploaded them.
    if (!file || (file.message_id === null && file.uploaded_by !== userId)) {
      res.status(404).json({ error: 'File not found' });
      return;
    }
    const access = await mayUseCase(userId, file.case_id);
    if (!access.allowed) {
      res.status(404).json({ error: 'File not found' });
      return;
    }
    res.set({
      'Content-Type': file.content_type,
      'Content-Disposition': downloadHeader(file.file_name),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=3600',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    res.send(file.data);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load the file' });
  }
});

// ---------- Agent: case history ----------

app.get('/agent/cases/:id/history', requireAuth, requireAgent, async (req, res) => {
  const idResult = idSchema.safeParse(req.params.id);
  if (!idResult.success) {
    res.status(404).json({ error: 'Case not found' });
    return;
  }
  try {
    const history = await getCaseHistory(idResult.data);
    if (history.length === 0) {
      res.status(404).json({ error: 'Case not found' });
      return;
    }
    res.json(history);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load the history' });
  }
});

// ---------- Agent: translation ----------

const translateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (_req, res) => String(res.locals.userId),
  message: { error: 'Too many translations. Please wait a moment.' },
});

// Translates the agent's reply into the customer's language. Nothing is
// sent: the agent checks the translation and presses Send.
app.post(
  '/agent/cases/:id/translate-reply',
  requireAuth,
  requireAgent,
  translateLimiter,
  async (req, res) => {
    const parsed = translateReplySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: validationMessage(parsed.error) });
      return;
    }
    try {
      const translated = await translateReply(parsed.data.text, parsed.data.language);
      if (!translated) {
        res.status(502).json({ error: 'The translation did not work. Please try again.' });
        return;
      }
      res.json({ translated });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Could not translate the reply' });
    }
  }
);

// Checks the language of older customer messages that were never checked,
// then returns the messages.
app.post(
  '/agent/cases/:id/translate-messages',
  requireAuth,
  requireAgent,
  translateLimiter,
  async (req, res) => {
    const idResult = idSchema.safeParse(req.params.id);
    if (!idResult.success) {
      res.status(404).json({ error: 'Case not found' });
      return;
    }
    try {
      if (!(await getCaseOwnerAndStatus(idResult.data))) {
        res.status(404).json({ error: 'Case not found' });
        return;
      }
      await translateUncheckedMessages(idResult.data);
      res.json(await listCaseMessages(idResult.data));
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Could not translate the messages' });
    }
  }
);

// ---------- Agent: saved replies (shared by all agents) ----------

app.get('/agent/saved-replies', requireAuth, requireAgent, async (_req, res) => {
  try {
    res.json(await listSavedReplies());
  } catch (err) {
    console.error(err);
    if (isMissingTable(err)) {
      res.status(503).json({ error: MISSING_TABLE_MESSAGE });
      return;
    }
    res.status(500).json({ error: 'Failed to load saved replies' });
  }
});

app.post('/agent/saved-replies', requireAuth, requireAgent, async (req, res) => {
  const parsed = savedReplySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: validationMessage(parsed.error) });
    return;
  }
  try {
    await addSavedReply(parsed.data.title, parsed.data.body, res.locals.userId);
    res.status(201).json(await listSavedReplies());
  } catch (err) {
    console.error(err);
    if (isMissingTable(err)) {
      res.status(503).json({ error: MISSING_TABLE_MESSAGE });
      return;
    }
    res.status(500).json({ error: 'Failed to save the reply' });
  }
});

app.put('/agent/saved-replies/:id', requireAuth, requireAgent, async (req, res) => {
  const idResult = idSchema.safeParse(req.params.id);
  const parsed = savedReplySchema.safeParse(req.body);
  if (!idResult.success) {
    res.status(404).json({ error: 'Saved reply not found' });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ error: validationMessage(parsed.error) });
    return;
  }
  try {
    if (!(await updateSavedReply(idResult.data, parsed.data.title, parsed.data.body))) {
      res.status(404).json({ error: 'Saved reply not found' });
      return;
    }
    res.json(await listSavedReplies());
  } catch (err) {
    console.error(err);
    if (isMissingTable(err)) {
      res.status(503).json({ error: MISSING_TABLE_MESSAGE });
      return;
    }
    res.status(500).json({ error: 'Failed to save the reply' });
  }
});

app.delete('/agent/saved-replies/:id', requireAuth, requireAgent, async (req, res) => {
  const idResult = idSchema.safeParse(req.params.id);
  if (!idResult.success) {
    res.status(404).json({ error: 'Saved reply not found' });
    return;
  }
  try {
    if (!(await deleteSavedReply(idResult.data))) {
      res.status(404).json({ error: 'Saved reply not found' });
      return;
    }
    res.json(await listSavedReplies());
  } catch (err) {
    console.error(err);
    if (isMissingTable(err)) {
      res.status(503).json({ error: MISSING_TABLE_MESSAGE });
      return;
    }
    res.status(500).json({ error: 'Failed to delete the reply' });
  }
});

// ---------- "… is typing" on a case conversation ----------

// The screens send this every few seconds while someone writes a reply.
// Extra ones from the same person within 2 seconds are ignored, so a fast
// typist does not cost a database lookup per key press.
const TYPING_GAP_MS = 2000;
const lastTyping = new Map<string, number>();

function tooSoonToAnnounce(userId: number, caseId: number): boolean {
  const key = `${userId}:${caseId}`;
  const now = Date.now();
  if (now - (lastTyping.get(key) ?? 0) < TYPING_GAP_MS) return true;
  lastTyping.set(key, now);
  // Forget old entries so the map does not grow for ever.
  if (lastTyping.size > 5000) {
    for (const [k, t] of lastTyping) if (now - t > TYPING_GAP_MS) lastTyping.delete(k);
  }
  return false;
}

const typingLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (_req, res) => String(res.locals.userId),
  message: { error: 'Too many requests.' },
});

app.post('/cases/:id/typing', requireAuth, typingLimiter, async (req, res) => {
  const idResult = idSchema.safeParse(req.params.id);
  if (!idResult.success) {
    res.status(404).json({ error: 'Case not found' });
    return;
  }
  const userId = res.locals.userId as number;
  if (tooSoonToAnnounce(userId, idResult.data)) {
    res.status(204).end();
    return;
  }
  try {
    const info = await getCaseOwnerAndStatus(idResult.data);
    if (!info || info.userId !== userId) {
      res.status(404).json({ error: 'Case not found' });
      return;
    }
    if (info.status !== 'closed') announceTyping(idResult.data, info.userId, userId, false);
    res.status(204).end();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed' });
  }
});

app.post(
  '/agent/cases/:id/typing',
  requireAuth,
  requireAgent,
  typingLimiter,
  async (req, res) => {
    const idResult = idSchema.safeParse(req.params.id);
    if (!idResult.success) {
      res.status(404).json({ error: 'Case not found' });
      return;
    }
    const userId = res.locals.userId as number;
    if (tooSoonToAnnounce(userId, idResult.data)) {
      res.status(204).end();
      return;
    }
    try {
      const info = await getCaseOwnerAndStatus(idResult.data);
      if (!info) {
        res.status(404).json({ error: 'Case not found' });
        return;
      }
      if (info.status !== 'closed') announceTyping(idResult.data, info.userId, userId, true);
      res.status(204).end();
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Failed' });
    }
  }
);

// ---------- Agent: knowledge base management ----------

app.get('/agent/kb', requireAuth, requireAgent, async (_req, res) => {
  try {
    res.json(await listAllArticles());
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load articles' });
  }
});

app.post('/agent/kb', requireAuth, requireAgent, async (req, res) => {
  const parsed = kbArticleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: validationMessage(parsed.error) });
    return;
  }
  try {
    await addArticle(parsed.data);
    res.status(201).json(await listAllArticles());
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to save article' });
  }
});

app.patch('/agent/kb/:id', requireAuth, requireAgent, async (req, res) => {
  const idResult = idSchema.safeParse(req.params.id);
  if (!idResult.success) {
    res.status(404).json({ error: 'Article not found' });
    return;
  }
  const parsed = kbUpdateSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: validationMessage(parsed.error) });
    return;
  }
  try {
    if (!(await updateArticle(idResult.data, parsed.data))) {
      res.status(404).json({ error: 'Article not found' });
      return;
    }
    res.json(await listAllArticles());
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update article' });
  }
});

// ---------- Agent: knowledge gaps (questions that found no article) ----------

app.get('/agent/kb/gaps', requireAuth, requireAgent, async (_req, res) => {
  try {
    res.json(await listOpenKnowledgeGaps());
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load knowledge gaps' });
  }
});

app.post(
  '/agent/kb/gaps/:id/resolve',
  requireAuth,
  requireAgent,
  async (req, res) => {
    const idResult = idSchema.safeParse(req.params.id);
    if (!idResult.success) {
      res.status(404).json({ error: 'Gap not found' });
      return;
    }
    try {
      if (!(await resolveKnowledgeGap(idResult.data))) {
        res.status(404).json({ error: 'Gap not found' });
        return;
      }
      res.json(await listOpenKnowledgeGaps());
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Failed to update knowledge gap' });
    }
  }
);

// ---------- Agent: skills (the case categories each agent handles) ----------

// The agent's own skills, and the whole team's, so everyone can see who
// handles what.
app.get('/agent/skills', requireAuth, requireAgent, async (_req, res) => {
  try {
    const [mine, team] = await Promise.all([
      getAgentSkills(res.locals.userId),
      listTeamSkills(),
    ]);
    res.json({ mine, team });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load skills' });
  }
});

// Each agent sets only their own skills.
app.put('/agent/skills', requireAuth, requireAgent, async (req, res) => {
  const parsed = skillsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: validationMessage(parsed.error) });
    return;
  }
  try {
    await setAgentSkills(res.locals.userId, parsed.data.categories);
    const [mine, team] = await Promise.all([
      getAgentSkills(res.locals.userId),
      listTeamSkills(),
    ]);
    res.json({ mine, team });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to save skills' });
  }
});

// ---------- Agent: email settings (which emails each agent gets) ----------

app.get('/agent/email-settings', requireAuth, requireAgent, async (_req, res) => {
  try {
    res.json(await getAgentEmailSettings(res.locals.userId));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load email settings' });
  }
});

app.put('/agent/email-settings', requireAuth, requireAgent, async (req, res) => {
  const parsed = emailSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: validationMessage(parsed.error) });
    return;
  }
  try {
    await setAgentEmailSettings(res.locals.userId, parsed.data);
    res.json(await getAgentEmailSettings(res.locals.userId));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to save email settings' });
  }
});

// ---------- Agent: supervisor dashboard ----------

app.get('/agent/insights', requireAuth, requireAgent, async (req, res) => {
  const parsed = insightsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: validationMessage(parsed.error) });
    return;
  }
  try {
    res.json(await getInsights(parsed.data.days, parsed.data.tz));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load insights' });
  }
});

// ---------- Agent: AI help on a case ----------

// A short summary of the case for the agent. Generated on request, not saved.
app.post(
  '/agent/cases/:id/summary',
  requireAuth,
  requireAgent,
  agentAiLimiter,
  async (req, res) => {
    const idResult = idSchema.safeParse(req.params.id);
    if (!idResult.success) {
      res.status(404).json({ error: 'Case not found' });
      return;
    }
    try {
      const caseForAi = await loadCaseForAi(idResult.data);
      if (!caseForAi) {
        res.status(404).json({ error: 'Case not found' });
        return;
      }
      const completion = await groq.chat.completions.create({
        model: MODEL,
        messages: summaryMessages(caseForAi),
      });
      const summary = completion.choices[0]?.message?.content?.trim();
      if (!summary) {
        res.status(502).json({ error: 'The AI did not return a summary. Please try again.' });
        return;
      }
      res.json({ summary });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Failed to summarise the case' });
    }
  }
);

// A draft reply to the customer. The agent edits it and sends it themselves.
app.post(
  '/agent/cases/:id/suggest-reply',
  requireAuth,
  requireAgent,
  agentAiLimiter,
  async (req, res) => {
    const idResult = idSchema.safeParse(req.params.id);
    if (!idResult.success) {
      res.status(404).json({ error: 'Case not found' });
      return;
    }
    try {
      const caseForAi = await loadCaseForAi(idResult.data);
      if (!caseForAi) {
        res.status(404).json({ error: 'Case not found' });
        return;
      }
      const articles = await findArticlesForCase(caseForAi);
      const completion = await groq.chat.completions.create({
        model: MODEL,
        messages: replyMessages(caseForAi, articles),
      });
      const reply = completion.choices[0]?.message?.content?.trim();
      if (!reply) {
        res.status(502).json({ error: 'The AI did not return a reply. Please try again.' });
        return;
      }
      res.json({
        reply: reply.slice(0, MAX_CASE_MESSAGE),
        sources: articles.map((a) => a.title),
      });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Failed to suggest a reply' });
    }
  }
);

// A draft knowledge base article written from a (usually resolved) case. The
// agent edits it and saves it with POST /agent/kb; nothing is saved here.
app.post(
  '/agent/cases/:id/draft-article',
  requireAuth,
  requireAgent,
  agentAiLimiter,
  async (req, res) => {
    const idResult = idSchema.safeParse(req.params.id);
    if (!idResult.success) {
      res.status(404).json({ error: 'Case not found' });
      return;
    }
    try {
      const caseForAi = await loadCaseForAi(idResult.data);
      if (!caseForAi) {
        res.status(404).json({ error: 'Case not found' });
        return;
      }
      const completion = await groq.chat.completions.create({
        model: MODEL,
        response_format: { type: 'json_object' },
        messages: articleDraftMessages(caseForAi),
      });
      const draft = parseArticleDraft(completion.choices[0]?.message?.content);
      if (!draft) {
        res.status(502).json({ error: 'The AI did not return an article. Please try again.' });
        return;
      }
      // Articles that may already cover the same problem.
      const similar = await searchKnowledge(`${draft.title} ${draft.keywords}`, 3);
      res.json({
        ...draft,
        similar: similar.map((a) => ({ id: a.id, title: a.title })),
      });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Failed to draft an article' });
    }
  }
);

// One knowledge base article, opened from the "Sources" under an answer.
// Customers may read it: the assistant answers from these articles anyway.
app.get('/kb/articles/:id', requireAuth, async (req, res) => {
  const idResult = idSchema.safeParse(req.params.id);
  if (!idResult.success) {
    res.status(404).json({ error: 'Article not found' });
    return;
  }
  try {
    const article = await getActiveArticle(idResult.data);
    if (!article) {
      res.status(404).json({ error: 'This article is no longer available.' });
      return;
    }
    res.json(article);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load the article' });
  }
});

const PORT = Number(process.env.PORT) || 3000;

// ---------- Agent: conversation with the customer on any case ----------

app.get(
  '/agent/cases/:id/messages',
  requireAuth,
  requireAgent,
  async (req, res) => {
    const idResult = idSchema.safeParse(req.params.id);
    if (!idResult.success) {
      res.status(404).json({ error: 'Case not found' });
      return;
    }
    try {
      if (!(await getCaseOwnerAndStatus(idResult.data))) {
        res.status(404).json({ error: 'Case not found' });
        return;
      }
      const messages = await listCaseMessages(idResult.data);
      // An agent is looking at the messages, so they are no longer new.
      await markCaseReadByAgent(idResult.data);
      res.json(messages);
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Failed to load messages' });
    }
  }
);

app.post(
  '/agent/cases/:id/messages',
  requireAuth,
  requireAgent,
  caseMessageLimiter,
  async (req, res) => {
    const idResult = idSchema.safeParse(req.params.id);
    if (!idResult.success) {
      res.status(404).json({ error: 'Case not found' });
      return;
    }
    const parsed = sendCaseMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: validationMessage(parsed.error) });
      return;
    }
    const { body, attachmentIds, translation } = parsed.data;
    try {
      const info = await getCaseOwnerAndStatus(idResult.data);
      if (!info) {
        res.status(404).json({ error: 'Case not found' });
        return;
      }
      // Same rule as for customers: a closed case takes no new messages.
      if (info.status === 'closed') {
        res.status(409).json({
          error:
            'This case is closed. Change its status to Open or In progress before replying.',
        });
        return;
      }
      if (!(await unsentBelongTo(attachmentIds, idResult.data, res.locals.userId))) {
        res.status(400).json({ error: 'A file could not be found. Please attach it again.' });
        return;
      }
      const messageId = await addCaseMessage(
        idResult.data,
        res.locals.userId,
        'agent',
        body,
        // Translated replies keep the agent's English, for other agents.
        translation && body ? translation : undefined
      );
      if (messageId !== null) {
        await attachToMessage(attachmentIds, messageId, idResult.data, res.locals.userId);
      }
      // Replying means the agent has read what the customer wrote.
      await markCaseReadByAgent(idResult.data);
      res.status(201).json(await listCaseMessages(idResult.data));
      void announceCaseChange(idResult.data);
      // Tell the customer (at most one email per case every 10 minutes).
      notifyAgentReply(idResult.data);
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Failed to send message' });
    }
  }
);

// Errors from reading a request body (too large, broken JSON) get a short
// JSON answer instead of Express's HTML error page.
app.use(
  (
    err: { type?: string; status?: number },
    _req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (res.headersSent) return next(err);
    if (err.type === 'entity.too.large') {
      res.status(413).json({ error: 'A file can be up to 5 MB.' });
      return;
    }
    if (err.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'The request could not be read.' });
      return;
    }
    console.error(err);
    res.status(err.status && err.status >= 400 && err.status < 600 ? err.status : 500).json({
      error: 'Something went wrong',
    });
  }
);

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});

// ---------- Background jobs, every minute ----------

// Emails that failed to send are tried again (they wait in email_outbox).
setInterval(() => {
  retryDueEmails().catch((err) => console.error('[email] Retry run failed:', err));
}, 60 * 1000);

// Customers' email replies are added to their cases (when turned on in .env).
if (inboundSettings().enabled) {
  console.log(`[inbound] Replying by email is on: checking ${inboundAddress()} every minute.`);
  void checkInbox();
  setInterval(() => void checkInbox(), 60 * 1000);
}