// Instant updates from the server (GET /live). One connection is shared by
// every screen in the tab; each screen subscribes with onCaseChange() and
// reloads when one of its cases changes. The screens still check every few
// seconds as well, so nothing is missed if the connection drops.

const API_URL = import.meta.env.VITE_API_URL as string;
const RECONNECT_MS = 5000;

// What the server sends. 'case' (no kind): something on the case changed.
// 'notes': an internal note was added (agents only).
// 'typing': someone is writing a reply; role says who.
// 'viewers': another agent opened or closed the case (agents only).
export type LiveEvent =
  | { caseId: number; kind: 'case' }
  | { caseId: number; kind: 'notes' }
  | { caseId: number; kind: 'typing'; role: 'agent' | 'customer' }
  | { caseId: number; kind: 'viewers' };

type Listener = (event: LiveEvent) => void;

const listeners = new Set<Listener>();
let connection: { token: string; stop: () => void } | null = null;

// Call fn whenever a case changes. Returns a function that unsubscribes.
export function onCaseChange(token: string, fn: (caseId: number) => void): () => void {
  return onLiveEvent(token, (e) => {
    if (e.kind === 'case') fn(e.caseId);
  });
}

// Call fn for every event (case changes, notes, typing).
export function onLiveEvent(token: string, fn: Listener): () => void {
  listeners.add(fn);
  if (connection?.token !== token) {
    connection?.stop();
    connection = connect(token);
  }
  return () => {
    listeners.delete(fn);
    // Close the connection once no screen is listening any more.
    if (listeners.size === 0 && connection) {
      connection.stop();
      connection = null;
    }
  };
}

function connect(token: string) {
  let stopped = false;
  let controller: AbortController | null = null;
  let retryTimer: number | undefined;

  async function run() {
    controller = new AbortController();
    try {
      // fetch (not EventSource) so the token goes in a header, not the URL.
      const res = await fetch(`${API_URL}/live`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
      // Logged out or the token expired: the normal requests handle that.
      if (res.status === 401) return;
      if (!res.ok || !res.body) throw new Error(`Live updates: ${res.status}`);

      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        // Events are separated by a blank line.
        let end: number;
        while ((end = buffer.indexOf('\n\n')) !== -1) {
          handleEvent(buffer.slice(0, end));
          buffer = buffer.slice(end + 2);
        }
      }
    } catch {
      // Network error or stopped; try again below unless stopped.
    }
    if (!stopped) retryTimer = window.setTimeout(run, RECONNECT_MS);
  }

  void run();
  return {
    token,
    stop() {
      stopped = true;
      window.clearTimeout(retryTimer);
      controller?.abort();
    },
  };
}

function handleEvent(block: string) {
  const data = block
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trim())
    .join('');
  if (!data) return; // a keep-alive comment
  try {
    const raw = JSON.parse(data) as { caseId?: unknown; kind?: unknown; role?: unknown };
    if (typeof raw.caseId !== 'number') return;
    let event: LiveEvent;
    if (raw.kind === undefined) event = { caseId: raw.caseId, kind: 'case' };
    else if (raw.kind === 'notes') event = { caseId: raw.caseId, kind: 'notes' };
    else if (raw.kind === 'viewers') event = { caseId: raw.caseId, kind: 'viewers' };
    else if (raw.kind === 'typing' && (raw.role === 'agent' || raw.role === 'customer'))
      event = { caseId: raw.caseId, kind: 'typing', role: raw.role };
    else return;
    listeners.forEach((fn) => fn(event));
  } catch {
    // Ignore anything we do not understand.
  }
}
