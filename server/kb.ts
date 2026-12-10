import sql from 'mssql';
import { getPool } from './db.js';

export type KbArticle = { id: number; title: string; content: string };

export const SEARCH_KNOWLEDGE_TOOL = {
  type: 'function' as const,
  function: {
    name: 'search_knowledge',
    description:
      'Search the Avaya support knowledge base. Call this before answering any support question. Write the search words in English, even if the customer writes in another language.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'A few English keywords, for example "one-way audio headset".',
        },
      },
      required: ['query'],
    },
  },
};

// Splits text into lowercase words of 3 or more letters or digits.
export function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3);
}

// Everyday words that appear in almost every article and say nothing about the topic.
const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'you', 'your', 'yours', 'our', 'ours', 'are',
  'was', 'were', 'that', 'this', 'these', 'those', 'from', 'have', 'has',
  'had', 'not', 'but', 'any', 'all', 'can', 'could', 'would', 'should',
  'will', 'what', 'when', 'where', 'which', 'who', 'why', 'how', 'please',
  'help', 'need', 'needs', 'want', 'does', 'did', 'doing', 'about', 'into',
  'than', 'then', 'there', 'their', 'them', 'they', 'also', 'just', 'get',
  'got', 'its', 'may', 'might', 'been', 'being', 'some', 'such', 'too',
  'very', 'out',
  // Every article is about an Avaya contact centre, so these say nothing
  // about the topic (the AI often adds "Avaya" to its searches).
  'avaya', 'centre', 'center',
]);

// Trims common word endings, so "agents", "calls" and "logging" become
// "agent", "call" and "log". The article text is searched for the trimmed
// word, so it also finds the longer forms ("agents", "calling"...).
export function stem(word: string): string {
  if (word.length > 4 && word.endsWith('ies')) return word.slice(0, -3) + 'y';
  if (word.length > 4 && /(ss|x|ch|sh)es$/.test(word)) return word.slice(0, -2);

  let base = word;
  if (word.length > 5 && word.endsWith('ing')) base = word.slice(0, -3);
  else if (word.length > 4 && word.endsWith('ed')) base = word.slice(0, -2);
  else if (
    word.length > 3 &&
    word.endsWith('s') &&
    !/(ss|us|is)$/.test(word)
  ) {
    return word.slice(0, -1);
  }

  // Too short to be safe (for example "string" -> "str"): keep the word.
  if (base === word || base.length < 4) return word;
  // "logging" -> "logg" -> "log"
  return /([bdgmnprt])\1$/.test(base) ? base.slice(0, -1) : base;
}

// Different ways of writing the same thing, turned into one word before
// searching, so "log in", "sign-in" and "logon" all become "login".
const PHRASES: [RegExp, string][] = [
  [/\b(?:log|sign)[\s-]?(?:in|on)\b/g, 'login'],
  [/\bwi[\s-]?fi\b/g, 'wifi'],
];

export function normalise(text: string): string {
  let result = text.toLowerCase();
  for (const [pattern, word] of PHRASES) result = result.replace(pattern, word);
  return result;
}

// The words the search really looks for: no filler words, no repeats.
export function searchTerms(text: string): string[] {
  const terms = words(normalise(text))
    .filter((w) => !STOP_WORDS.has(w))
    .map(stem)
    .filter((w) => !STOP_WORDS.has(w));
  return [...new Set(terms)];
}

// Words that customers use for the same thing. A question with one of them
// also finds articles that use another (it counts a little less than the
// customer's own word).
const SYNONYM_GROUPS = [
  ['login', 'logon', 'signin', 'password', 'credentials', 'locked', 'lockout'],
  ['audio', 'sound', 'voice', 'hear', 'silence', 'mute', 'muted'],
  ['headset', 'headphones', 'microphone', 'mic', 'earpiece'],
  ['choppy', 'robotic', 'jitter', 'lag', 'laggy', 'delay', 'breaking', 'crackling', 'echo', 'static'],
  ['report', 'dashboard', 'statistics', 'stats', 'analytics'],
  ['upgrade', 'update', 'patch', 'version', 'release'],
  ['licence', 'license', 'subscription', 'renewal', 'contract'],
  ['price', 'pricing', 'cost', 'quote', 'billing', 'invoice'],
  ['queue', 'routing', 'route', 'skill', 'vdn'],
  ['outage', 'down', 'offline', 'unavailable', 'crash', 'crashed'],
  ['severity', 'priority', 'urgent', 'critical'],
  ['wifi', 'wireless', 'network', 'internet', 'bandwidth'],
  ['hours', 'opening', 'schedule'],
  ['case', 'ticket', 'incident'],
];

// Each (trimmed) word -> the other words in its group.
const SYNONYMS = new Map<string, string[]>();
for (const group of SYNONYM_GROUPS) {
  const stems = [...new Set(group.map(stem))];
  for (const s of stems) {
    SYNONYMS.set(s, [...(SYNONYMS.get(s) ?? []), ...stems.filter((o) => o !== s)]);
  }
}

export function synonymsOf(term: string): string[] {
  return SYNONYMS.get(term) ?? [];
}

// How much a match counts: the customer's own word, a word with the same
// meaning, or the same word with one typing mistake.
const EXACT = 1;
const SYNONYM = 0.7;
const TYPO = 0.5;

// True if two words differ by at most one letter (added, removed or changed).
export function oneEditApart(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

// One part of an article (title, keywords or text), ready to search: each
// word as written and with its ending trimmed.
type Field = { raw: string[]; stems: Set<string> };

function toField(text: string): Field {
  const raw = [...new Set(words(normalise(text)))];
  return { raw, stems: new Set(raw.map(stem)) };
}

// Whether a search word is in a field: the same trimmed word, or a longer
// word starting with it ("config" finds "configuration").
function hasWord(field: Field, term: string): boolean {
  if (field.stems.has(term)) return true;
  return term.length >= 4 && field.raw.some((w) => w.startsWith(term));
}

// How strongly one search word is in a field: 1, 0.7, 0.5 or 0 (see above).
function matchStrength(field: Field, term: string): number {
  if (hasWord(field, term)) return EXACT;
  if (synonymsOf(term).some((s) => hasWord(field, s))) return SYNONYM;
  // Typing mistakes only for longer words: short ones would match too much.
  if (term.length >= 5 && field.raw.some((w) => w.length >= 4 && oneEditApart(w, term))) {
    return TYPO;
  }
  return 0;
}

type IndexedArticle = { title: Field; keywords: Field; content: Field };

function indexArticle(article: { title: string; keywords: string; content: string }): IndexedArticle {
  return {
    title: toField(article.title),
    keywords: toField(article.keywords ?? ''),
    content: toField(article.content),
  };
}

// How well one article matches one search word: a hit in the title counts 3,
// in the keywords 2 and in the text 1 (less for a synonym or typo).
function termScore(article: IndexedArticle, term: string): number {
  return (
    3 * matchStrength(article.title, term) +
    2 * matchStrength(article.keywords, term) +
    matchStrength(article.content, term)
  );
}

// How well an article matches the search words, without weighting rare words.
export function scoreArticle(
  terms: string[],
  article: { title: string; keywords: string; content: string }
): number {
  const indexed = indexArticle(article);
  return terms.reduce((sum, term) => sum + termScore(indexed, term), 0);
}

// Results scoring less than this share of the best one are left out, so a
// loosely related article does not come along with a good match.
const MIN_SHARE_OF_BEST = 0.3;

// Puts articles in order of how well they answer the question:
// - a word found in few articles counts more than one found in most
//   ("headset" says more than "call"),
// - an article that matches more of the question's words ranks higher.
export function rankArticles<T extends { title: string; keywords: string; content: string }>(
  query: string,
  articles: T[],
  limit = 3
): T[] {
  const terms = searchTerms(query);
  if (terms.length === 0 || articles.length === 0) return [];

  const indexed = articles.map(indexArticle);
  const perTerm = terms.map((term) => indexed.map((a) => termScore(a, term)));
  const weights = perTerm.map((scores) => {
    const found = scores.filter((s) => s > 0).length;
    return found === 0 ? 0 : 1 + Math.log(articles.length / found);
  });

  const scored = articles.map((article, i) => {
    let score = 0;
    let matched = 0;
    perTerm.forEach((scores, t) => {
      const s = scores[i] ?? 0;
      if (s > 0) matched++;
      score += (weights[t] ?? 0) * s;
    });
    // Covering more of the question's words matters.
    score *= 0.5 + (0.5 * matched) / terms.length;
    return { article, score };
  });

  const best = Math.max(...scored.map((s) => s.score));
  if (best <= 0) return [];
  return scored
    .filter((s) => s.score > 0 && s.score >= best * MIN_SHARE_OF_BEST)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.article);
}

export async function searchKnowledge(
  query: string,
  limit = 3
): Promise<KbArticle[]> {
  if (searchTerms(query).length === 0) return [];

  const pool = await getPool();
  const result = await pool
    .request()
    .query(
      'SELECT id, title, content, keywords FROM kb_articles WHERE is_active = 1'
    );

  const rows: (KbArticle & { keywords: string })[] = result.recordset;
  return rankArticles(query, rows, limit).map(({ id, title, content }) => ({
    id,
    title,
    content,
  }));
}

// One active article, for the "Sources" links under an answer. Null if it
// does not exist or is switched off.
export async function getActiveArticle(
  id: number
): Promise<{ id: number; title: string; content: string; updated_at: Date } | null> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('id', sql.Int, id)
    .query(
      'SELECT id, title, content, updated_at FROM kb_articles WHERE id = @id AND is_active = 1'
    );
  return result.recordset[0] ?? null;
}

// ---------- "Source:" line at the end of an answer ----------

export type SourceRef = { id: number; title: string };

// Lowercase letters and digits only, for comparing titles loosely.
function looseText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

// The assistant ends an answer with "Source: <article titles>". This takes
// that line out of the text and returns the articles it names. Only articles
// the search really returned count, so a made-up title is never shown.
export function extractSources(
  reply: string,
  found: SourceRef[]
): { text: string; sources: SourceRef[] } {
  const lines = reply.split('\n');
  let index = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    const plain = (lines[i] ?? '').replace(/[*_>`#]/g, '').trim();
    if (/^sources?\s*[:：]/i.test(plain)) {
      index = i;
      break;
    }
  }
  if (index === -1) {
    // No Source line: the assistant sometimes names the article in a
    // sentence instead ("The article "..." suggests..."). Those count too.
    const whole = looseText(reply);
    return {
      text: reply,
      sources: found.filter((a) => {
        const title = looseText(a.title);
        return title.length > 0 && whole.includes(title);
      }),
    };
  }

  const named = looseText((lines[index] ?? '').replace(/^.*?sources?\s*[:：]/i, ''));
  const sources: SourceRef[] = [];
  for (const article of found) {
    const title = looseText(article.title);
    if (!title || !named.includes(title)) continue;
    if (!sources.some((s) => s.id === article.id)) sources.push(article);
  }
  // Keep the order the assistant wrote them in.
  sources.sort((a, b) => named.indexOf(looseText(a.title)) - named.indexOf(looseText(b.title)));

  const text = [...lines.slice(0, index), ...lines.slice(index + 1)]
    .join('\n')
    .replace(/\n+\s*(?:-{3,}|\*{3,})?\s*$/, '')
    .trimEnd();
  return { text: text || reply, sources };
}

// ---------- Article management (used by agent-only routes) ----------

export type KbAdminArticle = {
  id: number;
  title: string;
  content: string;
  keywords: string;
  is_sample: boolean;
  is_active: boolean;
  updated_at: Date;
};

// All articles, including switched-off ones. Active articles first.
export async function listAllArticles(): Promise<KbAdminArticle[]> {
  const pool = await getPool();
  const result = await pool
    .request()
    .query(
      `SELECT id, title, content, keywords, is_sample, is_active, updated_at
       FROM kb_articles
       ORDER BY is_active DESC, title`
    );
  return result.recordset;
}

// New articles written by an agent are not samples.
export async function addArticle(data: {
  title: string;
  content: string;
  keywords: string;
}): Promise<number> {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('title', sql.NVarChar(200), data.title)
    .input('content', sql.NVarChar(sql.MAX), data.content)
    .input('keywords', sql.NVarChar(500), data.keywords)
    .query(
      `INSERT INTO kb_articles (title, content, keywords, is_sample)
       OUTPUT INSERTED.id
       VALUES (@title, @content, @keywords, 0)`
    );
  return result.recordset[0].id;
}

// Changes only the fields that are given. Editing the text clears the
// "sample" flag. Switching an article on or off does not.
// Returns false if the article does not exist.
export async function updateArticle(
  id: number,
  changes: {
    title?: string;
    content?: string;
    keywords?: string;
    isActive?: boolean;
  }
): Promise<boolean> {
  const textChanged =
    changes.title !== undefined ||
    changes.content !== undefined ||
    changes.keywords !== undefined;

  const pool = await getPool();
  const result = await pool
    .request()
    .input('id', sql.Int, id)
    .input('title', sql.NVarChar(200), changes.title ?? null)
    .input('content', sql.NVarChar(sql.MAX), changes.content ?? null)
    .input('keywords', sql.NVarChar(500), changes.keywords ?? null)
    .input('isActive', sql.Bit, changes.isActive ?? null)
    .input('textChanged', sql.Bit, textChanged)
    .query(
      `UPDATE kb_articles
       SET title = COALESCE(@title, title),
           content = COALESCE(@content, content),
           keywords = COALESCE(@keywords, keywords),
           is_active = COALESCE(@isActive, is_active),
           is_sample = CASE WHEN @textChanged = 1 THEN 0 ELSE is_sample END,
           updated_at = SYSUTCDATETIME()
       WHERE id = @id`
    );
  return (result.rowsAffected[0] ?? 0) > 0;
}