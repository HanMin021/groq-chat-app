import { describe, expect, it } from 'vitest';
import {
  encodeEvent,
  mergeToolCallDeltas,
  type CollectedToolCall,
} from './streaming.js';

describe('mergeToolCallDeltas (building tool calls from a streamed reply)', () => {
  it('joins arguments that arrive in pieces', () => {
    const calls: CollectedToolCall[] = [];
    mergeToolCallDeltas(calls, [
      { index: 0, id: 'call_1', function: { name: 'search_knowledge', arguments: '{"qu' } },
    ]);
    mergeToolCallDeltas(calls, [{ index: 0, function: { arguments: 'ery":"audio"}' } }]);
    expect(calls).toEqual([
      {
        id: 'call_1',
        type: 'function',
        function: { name: 'search_knowledge', arguments: '{"query":"audio"}' },
      },
    ]);
  });

  it('keeps separate calls apart by index', () => {
    const calls: CollectedToolCall[] = [];
    mergeToolCallDeltas(calls, [
      { index: 0, id: 'a', function: { name: 'search_knowledge', arguments: '{}' } },
      { index: 1, id: 'b', function: { name: 'open_case_form', arguments: '{}' } },
    ]);
    expect(calls.map((c) => [c.id, c.function.name])).toEqual([
      ['a', 'search_knowledge'],
      ['b', 'open_case_form'],
    ]);
  });

  it('does nothing with an empty list', () => {
    const calls: CollectedToolCall[] = [];
    mergeToolCallDeltas(calls, []);
    expect(calls).toEqual([]);
  });
});

describe('encodeEvent', () => {
  it('writes one line of JSON per event', () => {
    expect(encodeEvent({ type: 'delta', text: 'Hi\nthere' })).toBe(
      '{"type":"delta","text":"Hi\\nthere"}\n'
    );
  });
});
