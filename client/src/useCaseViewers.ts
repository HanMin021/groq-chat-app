import { useEffect, useState } from 'react';
import { sendViewing, stopViewing } from './api';
import { onLiveEvent } from './live';

// While a case is open, tells the server every 15 seconds and returns the
// other agents who have the same case open (their emails).
const HEARTBEAT_MS = 15 * 1000;

export function useCaseViewers(token: string, caseId: number): string[] {
  const [viewers, setViewers] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    function beat() {
      sendViewing(token, caseId)
        .then((r) => {
          if (!cancelled) setViewers(r.viewers);
        })
        .catch(() => {});
    }
    beat();
    const timer = setInterval(beat, HEARTBEAT_MS);
    // Someone opened or closed this case: ask who is here now.
    const stop = onLiveEvent(token, (e) => {
      if (e.caseId === caseId && e.kind === 'viewers') beat();
    });
    return () => {
      cancelled = true;
      clearInterval(timer);
      stop();
      stopViewing(token, caseId);
    };
  }, [token, caseId]);

  return viewers;
}
