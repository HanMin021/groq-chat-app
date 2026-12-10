import { z } from 'zod';

export const SEVERITIES = ['low', 'medium', 'high', 'urgent'] as const;
export const STATUSES = ['open', 'in_progress', 'resolved', 'closed'] as const;
export const CATEGORIES = [
  'login',
  'audio',
  'routing',
  'reports',
  'upgrades',
  'licences',
  'other',
] as const;

// A positive whole number, for ids that arrive in the address (e.g. /cases/12).
export const idSchema = z.coerce.number().int().positive();

// ---------- Login and sign-up ----------

const registerEmail = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email('Please enter a valid email address.').max(254, 'Email is too long.'));

export const registerSchema = z.object({
  email: registerEmail,
  // bcrypt only uses the first 72 bytes of a password, so we cap it there.
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(72, 'Password must be at most 72 characters.'),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().min(1, 'Email is required.').max(254),
  password: z.string().min(1, 'Password is required.').max(200),
});

// ---------- Chat ----------

export const chatSchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, 'message is required')
    .max(4000, 'Message is too long (up to 4000 characters).'),
  conversationId: z.number().int().positive().optional(),
  voice: z.boolean().optional(),
});

// ---------- Cases ----------

export const newCaseSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Title is required.')
    .max(200, 'Title must be at most 200 characters.'),
  description: z
    .string()
    .trim()
    .min(1, 'Description is required.')
    .max(5000, 'Description must be at most 5000 characters.'),
  severity: z.enum(SEVERITIES, 'Choose a severity: low, medium, high or urgent.'),
  category: z.enum(CATEGORIES, 'Choose a category.').default('other'),
  conversationId: z
    .number()
    .int()
    .positive()
    .nullish()
    .transform((v) => v ?? undefined),
});

export const caseUpdateSchema = z
  .object({
    status: z.enum(STATUSES, 'Invalid status.').optional(),
    category: z.enum(CATEGORIES, 'Invalid category.').optional(),
    assignedTo: z
      .number('Invalid assignee.')
      .int('Invalid assignee.')
      .positive('Invalid assignee.')
      .nullable()
      .optional(),
  })
  .refine(
    (v) =>
      v.status !== undefined ||
      v.assignedTo !== undefined ||
      v.category !== undefined,
    'Nothing to update'
  );

export const noteSchema = z.object({
  note: z
    .string()
    .trim()
    .min(1, 'Please write a note.')
    .max(5000, 'A note can be up to 5000 characters.'),
});

// Turns a failed validation into one short message for the customer or agent.

// ---------- Case messages (customer <-> agent) ----------

export const caseMessageSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, 'Please write a message.')
    .max(2000, 'A message can be up to 2000 characters.'),
});

// ---------- Knowledge base articles (agents) ----------

const kbTitle = z
  .string()
  .trim()
  .min(1, 'Title is required.')
  .max(200, 'Title must be at most 200 characters.');

const kbContent = z
  .string()
  .trim()
  .min(1, 'Content is required.')
  .max(10000, 'Content must be at most 10000 characters.');

const kbKeywords = z
  .string()
  .trim()
  .max(500, 'Keywords must be at most 500 characters.');

// A new article. Keywords are optional.
export const kbArticleSchema = z.object({
  title: kbTitle,
  content: kbContent,
  keywords: kbKeywords.default(''),
});

// A change to an article: send only the fields that change.
export const kbUpdateSchema = z
  .object({
    title: kbTitle.optional(),
    content: kbContent.optional(),
    keywords: kbKeywords.optional(),
    isActive: z.boolean().optional(),
  })
  .refine(
    (v) =>
      v.title !== undefined ||
      v.content !== undefined ||
      v.keywords !== undefined ||
      v.isActive !== undefined,
    'Nothing to update'
  );
  
export function validationMessage(error: z.ZodError): string {
  return error.issues[0]?.message ?? 'Invalid request.';
}

// ---------- Feedback ----------

// Thumbs up (1), thumbs down (-1), or null to take the vote back.
export const messageFeedbackSchema = z.object({
  rating: z.union([z.literal(1), z.literal(-1), z.null()]),
});

// A customer's rating of a resolved case: 1 to 5 stars and an optional comment.
export const caseRatingSchema = z.object({
  rating: z
    .number()
    .int('Please choose 1 to 5 stars.')
    .min(1, 'Please choose 1 to 5 stars.')
    .max(5, 'Please choose 1 to 5 stars.'),
  comment: z
    .string()
    .trim()
    .max(1000, 'A comment can be up to 1000 characters.')
    .optional(),
});

// ---------- Insights (supervisor dashboard) ----------

export const insightsQuerySchema = z.object({
  days: z.coerce
    .number()
    .refine((d) => d === 7 || d === 30 || d === 90, 'days must be 7, 30 or 90')
    .default(30),
  // The viewer's time zone, in minutes ahead of UTC (Malaysia is 480).
  tz: z.coerce.number().int().min(-840).max(840).default(0),
});

// ---------- Possible duplicate cases ----------

export const similarCasesSchema = z.object({
  title: z.string().trim().max(200).default(''),
  description: z.string().trim().max(5000).default(''),
});

// ---------- Agent skills ----------

export const skillsSchema = z.object({
  categories: z.array(z.enum(CATEGORIES, 'Invalid category.')).max(CATEGORIES.length),
});

// ---------- Agent email settings ----------

export const emailSettingsSchema = z.object({
  caseAssigned: z.boolean(),
  customerReply: z.boolean(),
  urgentUnassigned: z.boolean(),
});

// ---------- Renaming a chat ----------

export const renameConversationSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Please enter a name.')
    .max(200, 'A name can be up to 200 characters.'),
});

// ---------- Saved replies (agents) ----------

export const savedReplySchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Please give the reply a name.')
    .max(100, 'A name can be up to 100 characters.'),
  body: z
    .string()
    .trim()
    .min(1, 'Please write the reply.')
    .max(2000, 'A reply can be up to 2000 characters.'),
});

// ---------- Searching the agent case list ----------

// "Created" filter: within the last day, 7 days or 30 days.
export const CREATED_WITHIN_DAYS = { '1d': 1, '7d': 7, '30d': 30 } as const;

export const caseSearchSchema = z.object({
  q: z
    .string()
    .trim()
    .max(100, 'A search can be up to 100 characters.')
    .optional()
    .transform((v) => (v ? v : undefined)),
  created: z.enum(['', '1d', '7d', '30d'], { error: 'Invalid date filter.' }).optional(),
});

// Text for SQL LIKE, so %, _ and [ typed by the agent are matched as
// themselves and not as wildcards.
export function likeContains(text: string): string {
  return `%${text.replace(/[[%_]/g, (ch) => `[${ch}]`)}%`;
}

// "#17" or "17" also finds case number 17.
export function caseNumberIn(text: string): number | null {
  const match = /^#?(\d{1,9})$/.exec(text.trim());
  return match ? Number(match[1]) : null;
}

// ---------- Merging duplicate cases ----------

export const mergeCaseSchema = z.object({
  into: z
    .number('Enter the number of the case to merge into.')
    .int('Enter the number of the case to merge into.')
    .positive('Enter the number of the case to merge into.')
    .max(2147483647, 'There is no case with that number.'),
});

// ---------- Spreadsheet report ----------

// The viewer's time zone, in minutes ahead of UTC (Malaysia is 480).
export const reportTzSchema = z.coerce.number().int().min(-840).max(840).catch(0);

// ---------- Forgot password ----------

export const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().min(1, 'Please enter your email.').max(254),
});

export const resetPasswordSchema = z.object({
  token: z.string().trim().min(20, 'This reset link is not valid.').max(200, 'This reset link is not valid.'),
  // The same rules as when signing up.
  password: registerSchema.shape.password,
});

// ---------- Messages with files and translations ----------

export const MAX_ATTACHMENTS = 5;

// A message needs text, a file, or both.
export const sendCaseMessageSchema = z
  .object({
    body: z.string().trim().max(2000, 'A message can be up to 2000 characters.').default(''),
    attachmentIds: z
      .array(z.number().int().positive())
      .max(MAX_ATTACHMENTS, `Up to ${MAX_ATTACHMENTS} files can be sent at once.`)
      .default([]),
    // Agents only: the reply was translated from this English text.
    translation: z
      .object({
        language: z.string().trim().min(1).max(40),
        english: z.string().trim().min(1).max(2000),
      })
      .optional(),
  })
  .refine((m) => m.body !== '' || m.attachmentIds.length > 0, {
    message: 'Please write a message.',
  });

export const translateReplySchema = z.object({
  text: z.string().trim().min(1, 'Write your reply first.').max(2000, 'A message can be up to 2000 characters.'),
  language: z.string().trim().min(1).max(40),
});

// ---------- Case tags ----------

export const MAX_TAGS_PER_CASE = 10;
export const MAX_TAG_LENGTH = 24;

// Tidies a tag: lower case, spaces become "-", only letters, numbers and "-"
// are kept. Returns null if nothing is left.
export function normaliseTag(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const tag = raw
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, MAX_TAG_LENGTH)
    .replace(/-$/, '');
  return tag === '' ? null : tag;
}

// Tidies a list of tags: empty ones dropped, duplicates removed, order kept.
export function cleanTags(raw: unknown[]): string[] {
  const seen = new Set<string>();
  for (const r of raw) {
    const tag = normaliseTag(r);
    if (tag) seen.add(tag);
  }
  return [...seen];
}

const tagText = z.string('Invalid tag.').max(100, 'A tag can be up to 24 characters.');

// PUT /agent/cases/:id/tags: the case's full new list of tags.
export const caseTagsSchema = z.object({
  tags: z
    .array(tagText, 'Invalid tags.')
    .max(50, `A case can have up to ${MAX_TAGS_PER_CASE} tags.`)
    .transform(cleanTags)
    .refine((t) => t.length <= MAX_TAGS_PER_CASE, `A case can have up to ${MAX_TAGS_PER_CASE} tags.`),
});

// ---------- Bulk actions on the agent dashboard ----------

export const MAX_BULK_CASES = 100;

export const bulkCaseSchema = z
  .object({
    ids: z
      .array(z.number('Invalid case.').int('Invalid case.').positive('Invalid case.'), 'Pick some cases.')
      .min(1, 'Pick at least one case.')
      .max(MAX_BULK_CASES, `You can change up to ${MAX_BULK_CASES} cases at once.`)
      .transform((ids) => [...new Set(ids)]),
    status: z.enum(STATUSES, 'Invalid status.').optional(),
    assignedTo: z
      .number('Invalid assignee.')
      .int('Invalid assignee.')
      .positive('Invalid assignee.')
      .nullable()
      .optional(),
    addTag: tagText
      .optional()
      .transform((t, ctx) => {
        if (t === undefined) return undefined;
        const tag = normaliseTag(t);
        if (!tag) {
          ctx.addIssue({ code: 'custom', message: 'Please type a tag.' });
          return z.NEVER;
        }
        return tag;
      }),
  })
  .refine(
    (v) => v.status !== undefined || v.assignedTo !== undefined || v.addTag !== undefined,
    'Choose what to change.'
  );
