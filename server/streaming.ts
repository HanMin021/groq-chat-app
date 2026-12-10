// Helpers for streaming chat replies to the browser.

// A tool call put together from the small pieces a streamed reply sends.
export type CollectedToolCall = {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
};

// One piece of a tool call, as it arrives in a streamed chunk.
export type ToolCallDelta = {
  index: number;
  id?: string;
  function?: { name?: string; arguments?: string };
};

// Adds streamed pieces to the tool calls collected so far. Pieces with the same
// index belong to the same call: the id and name come once, and the arguments
// arrive a few characters at a time.
export function mergeToolCallDeltas(
  calls: CollectedToolCall[],
  deltas: ToolCallDelta[]
): void {
  for (const d of deltas) {
    let call = calls[d.index];
    if (!call) {
      call = { id: '', type: 'function', function: { name: '', arguments: '' } };
      calls[d.index] = call;
    }
    if (d.id) call.id = d.id;
    if (d.function?.name) call.function.name += d.function.name;
    if (d.function?.arguments) call.function.arguments += d.function.arguments;
  }
}

// What the server sends to the browser while a reply is being written.
// Each event is one line of JSON.
export type ChatStreamEvent =
  | { type: 'start'; conversationId: number }
  | { type: 'delta'; text: string }
  // Text sent so far was only a lead-in to a tool call: clear it.
  | { type: 'reset' }
  | {
      type: 'done';
      reply: string;
      // The saved answer's id, so the customer can give it a thumbs up or down.
      messageId: number;
      // The knowledge base articles the answer is based on.
      sources: { id: number; title: string }[];
      caseForm?: {
        title: string;
        description: string;
        severity: string;
        category: string;
      };
    }
  | { type: 'error'; error: string };

export function encodeEvent(event: ChatStreamEvent): string {
  return `${JSON.stringify(event)}\n`;
}
