import { describe, expect, it } from 'vitest';
import { caseFormReason, parseNewCase } from './cases.js';
import { scoreArticle, searchTerms, stem, words } from './kb.js';

describe('parseNewCase (the case draft the AI sends back)', () => {
  const draft = JSON.stringify({
    title: '  Audio problem  ',
    description: ' No sound on calls ',
    severity: 'high',
  });

  it('accepts a valid draft, trims it and attaches the conversation id', () => {
    expect(parseNewCase(draft, 7)).toEqual({
      title: 'Audio problem',
      description: 'No sound on calls',
      severity: 'high',
      conversationId: 7,
    });
  });

  it('cuts a very long title to 200 characters', () => {
    const long = JSON.stringify({
      title: 'a'.repeat(300),
      description: 'd',
      severity: 'low',
    });
    expect(parseNewCase(long, 1)?.title).toHaveLength(200);
  });

  it('returns null for text that is not JSON', () => {
    expect(parseNewCase('not json at all', 1)).toBeNull();
  });

  it('returns null when a field is missing', () => {
    expect(parseNewCase(JSON.stringify({ title: 'T', severity: 'low' }), 1)).toBeNull();
  });

  it('returns null for an unknown severity', () => {
    const bad = JSON.stringify({ title: 'T', description: 'D', severity: 'banana' });
    expect(parseNewCase(bad, 1)).toBeNull();
  });

  it('returns null for an empty title', () => {
    const bad = JSON.stringify({ title: '   ', description: 'D', severity: 'low' });
    expect(parseNewCase(bad, 1)).toBeNull();
  });
});

describe('words (search words)', () => {
  it('splits text into lowercase words and drops punctuation', () => {
    expect(words('One-way audio, headset!')).toEqual([
      'one',
      'way',
      'audio',
      'headset',
    ]);
  });

  it('drops words shorter than 3 characters', () => {
    expect(words('a an of')).toEqual([]);
  });
});

describe('scoreArticle (how well an article matches)', () => {
  const article = {
    title: 'One-way audio',
    keywords: 'headset rtp',
    content: 'Check the headset first.',
  };

  it('counts 3 for the title, 2 for keywords and 1 for the text', () => {
    // "audio": title only = 3. "headset": keywords 2 + text 1 = 3.
    expect(scoreArticle(['audio', 'headset'], article)).toBe(6);
  });

  it('ignores upper and lower case in the article', () => {
    expect(
      scoreArticle(['audio'], { title: 'AUDIO', keywords: '', content: '' })
    ).toBe(3);
  });

  it('returns 0 when nothing matches', () => {
    expect(scoreArticle(['licence'], article)).toBe(0);
  });
});

describe('searchTerms (what the search actually looks for)', () => {
  it('drops filler words', () => {
    expect(searchTerms('How do I check our one-way audio?')).toEqual([
      'check',
      'one',
      'way',
      'audio',
    ]);
  });

  it('removes repeated words', () => {
    expect(searchTerms('audio audio headset')).toEqual(['audio', 'headset']);
  });

  it('returns nothing when only filler words are left', () => {
    expect(searchTerms('What can you do for us?')).toEqual([]);
  });
});


describe('stem (word endings)', () => {
  it('trims plurals', () => {
    expect(stem('agents')).toBe('agent');
    expect(stem('calls')).toBe('call');
    expect(stem('queries')).toBe('query');
    expect(stem('switches')).toBe('switch');
  });

  it('trims -ing and -ed, and a doubled last letter', () => {
    expect(stem('logging')).toBe('log');
    expect(stem('failed')).toBe('fail');
    expect(stem('calling')).toBe('call');
  });

  it('leaves words that would be cut too short or are not plurals', () => {
    expect(stem('status')).toBe('status');
    expect(stem('class')).toBe('class');
    expect(stem('string')).toBe('string');
    expect(stem('tried')).toBe('tried');
    expect(stem('audio')).toBe('audio');
  });
});

describe('searchTerms with word endings', () => {
  it('turns plural and -ing forms into one base word', () => {
    expect(searchTerms('agents logging calls')).toEqual(['agent', 'log', 'call']);
  });

  it('treats "agent" and "agents" as the same word', () => {
    expect(searchTerms('agent agents')).toEqual(['agent']);
  });

  it('lets a plural question find a singular article', () => {
    const article = { title: 'Headset checks', keywords: '', content: '' };
    expect(scoreArticle(searchTerms('my headsets'), article)).toBeGreaterThan(0);
  });
});
describe('caseFormReason (spotting knowledge gaps from the case form)', () => {
  it('reads a known reason', () => {
    expect(caseFormReason('{"reason":"not_in_knowledge_base"}')).toBe(
      'not_in_knowledge_base'
    );
    expect(caseFormReason('{"reason":"customer_request"}')).toBe('customer_request');
  });

  it('ignores a missing, unknown or broken reason', () => {
    expect(caseFormReason('{"title":"x"}')).toBeNull();
    expect(caseFormReason('{"reason":"something_else"}')).toBeNull();
    expect(caseFormReason('not json')).toBeNull();
  });
});
