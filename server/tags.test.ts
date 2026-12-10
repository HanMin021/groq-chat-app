import { describe, expect, it } from 'vitest';
import {
  bulkCaseSchema,
  caseTagsSchema,
  cleanTags,
  MAX_TAG_LENGTH,
  normaliseTag,
} from './validation.js';

describe('normaliseTag', () => {
  it('tidies tags into lower case with dashes', () => {
    expect(normaliseTag('VIP')).toBe('vip');
    expect(normaliseTag('  Follow up ')).toBe('follow-up');
    expect(normaliseTag('needs_callback')).toBe('needs-callback');
    expect(normaliseTag('outage!!')).toBe('outage');
    expect(normaliseTag('--a--b--')).toBe('a-b');
  });

  it('keeps letters from other languages', () => {
    expect(normaliseTag('Pelanggan')).toBe('pelanggan');
    expect(normaliseTag('紧急')).toBe('紧急');
  });

  it('cuts long tags without leaving a dash at the end', () => {
    const tag = normaliseTag('a'.repeat(23) + ' b' + 'c'.repeat(10))!;
    expect(tag.length).toBeLessThanOrEqual(MAX_TAG_LENGTH);
    expect(tag.endsWith('-')).toBe(false);
  });

  it('returns null when nothing is left', () => {
    expect(normaliseTag('   ')).toBeNull();
    expect(normaliseTag('!!!')).toBeNull();
    expect(normaliseTag(42)).toBeNull();
  });
});

describe('cleanTags', () => {
  it('drops empty tags and duplicates, keeping the order', () => {
    expect(cleanTags(['VIP', 'outage', 'vip', '', '  ', 'Outage'])).toEqual(['vip', 'outage']);
  });
});

describe('caseTagsSchema', () => {
  it('accepts and tidies a list', () => {
    expect(caseTagsSchema.parse({ tags: ['VIP', 'Follow up'] }).tags).toEqual(['vip', 'follow-up']);
    expect(caseTagsSchema.parse({ tags: [] }).tags).toEqual([]);
  });

  it('allows at most 10 different tags', () => {
    const tags = Array.from({ length: 11 }, (_, i) => `tag${i}`);
    expect(caseTagsSchema.safeParse({ tags }).success).toBe(false);
    // Duplicates do not count twice.
    expect(caseTagsSchema.safeParse({ tags: [...tags.slice(0, 10), 'TAG0'] }).success).toBe(true);
  });

  it('rejects anything that is not a list of text', () => {
    expect(caseTagsSchema.safeParse({ tags: 'vip' }).success).toBe(false);
    expect(caseTagsSchema.safeParse({ tags: [1] }).success).toBe(false);
  });
});

describe('bulkCaseSchema', () => {
  it('accepts a status, an agent or a tag for some cases', () => {
    expect(bulkCaseSchema.parse({ ids: [3, 1, 3], status: 'resolved' })).toEqual({
      ids: [3, 1],
      status: 'resolved',
    });
    expect(bulkCaseSchema.parse({ ids: [1], assignedTo: null }).assignedTo).toBeNull();
    expect(bulkCaseSchema.parse({ ids: [1], addTag: ' VIP ' }).addTag).toBe('vip');
  });

  it('needs at least one case and something to change', () => {
    expect(bulkCaseSchema.safeParse({ ids: [], status: 'open' }).success).toBe(false);
    expect(bulkCaseSchema.safeParse({ ids: [1] }).success).toBe(false);
  });

  it('rejects bad values', () => {
    expect(bulkCaseSchema.safeParse({ ids: [1], status: 'done' }).success).toBe(false);
    expect(bulkCaseSchema.safeParse({ ids: [0], status: 'open' }).success).toBe(false);
    expect(bulkCaseSchema.safeParse({ ids: [1], addTag: '!!!' }).success).toBe(false);
    expect(bulkCaseSchema.safeParse({ ids: Array.from({ length: 101 }, (_, i) => i + 1), status: 'open' }).success).toBe(false);
  });
});
