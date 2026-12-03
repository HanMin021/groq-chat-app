import { describe, expect, it } from 'vitest';
import { customerLanguage, isEnglish, parseDetection } from './translate.js';

describe('parseDetection', () => {
  it('keeps the English version of a message in another language', () => {
    const raw = JSON.stringify({ language: 'malay', english: 'My password is lost' });
    expect(parseDetection(raw, 'Kata laluan saya hilang')).toEqual({
      language: 'Malay',
      english: 'My password is lost',
    });
  });

  it('stores no translation for English messages', () => {
    const raw = JSON.stringify({ language: 'English', english: 'Hello' });
    expect(parseDetection(raw, 'Hello')).toEqual({ language: 'English', english: null });
  });

  it('stores no translation when the AI only repeated the text', () => {
    const raw = JSON.stringify({ language: 'Malay', english: 'ok' });
    expect(parseDetection(raw, 'ok')).toEqual({ language: 'Malay', english: null });
  });

  it('gives up on answers it cannot read', () => {
    expect(parseDetection('not json', 'x')).toBeNull();
    expect(parseDetection(JSON.stringify({ english: 'x' }), 'x')).toBeNull();
    expect(parseDetection(null, 'x')).toBeNull();
  });
});

describe('customerLanguage', () => {
  const msg = (sender_role: string, language: string | null) => ({ sender_role, language });

  it("answers in the language of the customer's latest message", () => {
    expect(customerLanguage([msg('customer', 'Malay'), msg('agent', null)])).toBe('Malay');
  });

  it('is null when the latest customer message is English', () => {
    expect(customerLanguage([msg('customer', 'Malay'), msg('customer', 'English')])).toBeNull();
  });

  it('skips messages not checked yet', () => {
    expect(customerLanguage([msg('customer', 'Chinese'), msg('customer', null)])).toBe('Chinese');
    expect(customerLanguage([])).toBeNull();
  });

  it('recognises English', () => {
    expect(isEnglish('English')).toBe(true);
    expect(isEnglish('english (US)')).toBe(true);
    expect(isEnglish('Malay')).toBe(false);
  });
});
