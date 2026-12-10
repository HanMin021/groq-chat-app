import { describe, expect, it } from 'vitest';
import {
  extractSources,
  normalise,
  oneEditApart,
  rankArticles,
  searchTerms,
  synonymsOf,
} from './kb.js';

// A small knowledge base like the sample one in schema.sql.
const ARTICLES = [
  {
    id: 1,
    title: 'Agents cannot log in',
    keywords: 'login password locked account',
    content: 'Check the username and password, the network or VPN, and that the account is not locked.',
  },
  {
    id: 2,
    title: 'One-way audio or no audio on calls',
    keywords: 'audio headset microphone firewall',
    content: 'Check the headset, test with another headset, and check the firewall or VPN.',
  },
  {
    id: 3,
    title: 'Poor or choppy call quality',
    keywords: 'choppy jitter bandwidth wifi',
    content: 'Common causes are limited bandwidth, unstable Wi-Fi and VPN overhead on calls.',
  },
  {
    id: 4,
    title: 'Reports or dashboards missing data',
    keywords: 'report dashboard missing data filter',
    content: 'Check the date range and filters, and permissions on the calls data.',
  },
  {
    id: 5,
    title: 'Licences and contracts',
    keywords: 'licence contract pricing',
    content: 'This assistant cannot change licences. Ask your account manager.',
  },
];

const ids = (query: string) => rankArticles(query, ARTICLES).map((a) => a.id);

describe('normalise (one spelling for the same thing)', () => {
  it('turns "log in", "sign-in" and "log on" into "login"', () => {
    expect(normalise('I cannot log in')).toBe('i cannot login');
    expect(normalise('Sign-in fails')).toBe('login fails');
    expect(normalise('log on')).toBe('login');
  });

  it('turns "Wi-Fi" into "wifi"', () => {
    expect(normalise('Wi-Fi is slow')).toBe('wifi is slow');
  });

  it('lets "sign in" find a "log in" article', () => {
    expect(searchTerms('cannot sign in')).toContain('login');
    expect(ids('our staff cannot sign in')[0]).toBe(1);
  });
});

describe('synonyms', () => {
  it('knows that sound means audio and license means licence', () => {
    expect(synonymsOf('sound')).toContain('audio');
    expect(synonymsOf('license')).toContain('licence');
  });

  it('finds the audio article for a question about sound', () => {
    expect(ids('no sound when customers call')[0]).toBe(2);
  });

  it('finds the licence article for the American spelling', () => {
    expect(ids('license renewal')[0]).toBe(5);
  });

  it('finds the reports article for "stats"', () => {
    expect(ids('stats are empty')[0]).toBe(4);
  });
});

describe('typing mistakes', () => {
  it('sees words one letter apart', () => {
    expect(oneEditApart('headset', 'headest')).toBe(false); // two letters swapped = 2 edits
    expect(oneEditApart('headset', 'hedset')).toBe(true);
    expect(oneEditApart('firewall', 'firewal')).toBe(true);
    expect(oneEditApart('audio', 'radio')).toBe(false);
    expect(oneEditApart('dashbord', 'dashboard')).toBe(true);
  });

  it('still finds the article with a misspelt word', () => {
    expect(ids('dashbord empty')[0]).toBe(4);
    expect(ids('hedset problem')[0]).toBe(2);
  });
});

describe('rankArticles (best answer first)', () => {
  it('ranks the article that matches the rare words first', () => {
    // "calls" is in many articles; "choppy" only in one.
    expect(ids('choppy calls')[0]).toBe(3);
  });

  it('leaves out loosely related articles', () => {
    // Only the audio article is about headsets and firewalls.
    expect(ids('headset firewall')).toEqual([2]);
  });

  it('returns nothing for an unrelated question', () => {
    expect(ids('weather tomorrow')).toEqual([]);
  });

  it('ignores "Avaya" and "contact centre", which every article is about', () => {
    expect(searchTerms('license renewal Avaya contact centre')).toEqual(['license', 'renewal', 'contact']);
    const withAvaya = [
      ...ARTICLES,
      { id: 6, title: 'Connect WhatsApp', keywords: 'whatsapp avaya', content: 'Ask support.' },
    ];
    expect(rankArticles('check license Avaya', withAvaya).map((a) => a.id)).toEqual([5]);
  });

  it('returns nothing for filler words only', () => {
    expect(ids('what can you do for us')).toEqual([]);
  });

  it('returns at most the asked number of articles', () => {
    expect(rankArticles('check', ARTICLES, 2).length).toBeLessThanOrEqual(2);
  });

  it('does not match inside other words', () => {
    // "port" must not find "report".
    expect(ids('port')).toEqual([]);
  });
});

describe('extractSources (the "Source:" line under an answer)', () => {
  const found = [
    { id: 1, title: 'Agents cannot log in' },
    { id: 2, title: 'One-way audio or no audio on calls' },
  ];

  it('takes the line out and returns the named article', () => {
    const reply = 'Check the password.\n\nSource: Agents cannot log in';
    expect(extractSources(reply, found)).toEqual({
      text: 'Check the password.',
      sources: [{ id: 1, title: 'Agents cannot log in' }],
    });
  });

  it('reads bold, plural and several titles, in the order written', () => {
    const reply =
      'Do this.\n\n**Sources:** One-way audio or no audio on calls, Agents cannot log in';
    const result = extractSources(reply, found);
    expect(result.text).toBe('Do this.');
    expect(result.sources.map((s) => s.id)).toEqual([2, 1]);
  });

  it('ignores a title the search never returned', () => {
    const reply = 'Answer.\nSource: Made-up article';
    expect(extractSources(reply, found)).toEqual({ text: 'Answer.', sources: [] });
  });

  it('leaves an answer without a Source line unchanged', () => {
    expect(extractSources('Just text.', found)).toEqual({ text: 'Just text.', sources: [] });
  });

  it('counts an article named inside the answer when there is no Source line', () => {
    const reply = 'The article **“Agents cannot log in”** suggests checking the password.';
    expect(extractSources(reply, found)).toEqual({
      text: reply,
      sources: [{ id: 1, title: 'Agents cannot log in' }],
    });
  });

  it('removes a separator line left before the Source line', () => {
    const reply = 'Answer.\n\n---\nSource: Agents cannot log in';
    expect(extractSources(reply, found).text).toBe('Answer.');
  });
});
