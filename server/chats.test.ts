import { describe, expect, it } from 'vitest';
import { trimHistory, type ChatMessage } from './chats.js';

const user = (content: string): ChatMessage => ({ role: 'user', content });
const bot = (content: string): ChatMessage => ({ role: 'assistant', content });

describe('trimHistory (how much of a chat is sent to the AI)', () => {
  it('keeps a short chat as it is', () => {
    const chat = [user('hi'), bot('hello'), user('help'), bot('sure')];
    expect(trimHistory(chat, 100)).toEqual({ messages: chat, trimmed: false });
  });

  it('drops the oldest messages when the chat is too long', () => {
    const chat = [user('aaaaa'), bot('bbbbb'), user('cc'), bot('dd')];
    expect(trimHistory(chat, 4)).toEqual({
      messages: [user('cc'), bot('dd')],
      trimmed: true,
    });
  });

  it('always starts the kept part with a customer message', () => {
    // "bb" fits in the budget, but a chat cannot start with an AI reply.
    const chat = [user('aaaaaa'), bot('bb'), user('cc'), bot('dd')];
    expect(trimHistory(chat, 6)).toEqual({
      messages: [user('cc'), bot('dd')],
      trimmed: true,
    });
  });

  it('returns nothing when even the newest message is too long', () => {
    expect(trimHistory([user('x'.repeat(50))], 10)).toEqual({
      messages: [],
      trimmed: true,
    });
  });

  it('handles an empty chat', () => {
    expect(trimHistory([], 10)).toEqual({ messages: [], trimmed: false });
  });
});
