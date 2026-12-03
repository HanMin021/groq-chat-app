import { useCallback, useEffect, useRef, useState } from 'react';
import { playChime, showDesktopAlert } from './alerts';

// Small pop-up alerts in the corner, e.g. "New message on case #12".
// Each one closes by itself after a few seconds. Shown by ToastStack.

export type Toast = {
  id: number;
  title: string;
  body: string;
  // Shows an "Open" button that runs this and closes the alert.
  onOpen?: () => void;
};

const SHOW_MS = 8000;
const MAX_SHOWN = 3;

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, number>());

  const dismiss = useCallback((id: number) => {
    window.clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const push = useCallback(
    (toast: Omit<Toast, 'id'>) => {
      const id = nextId.current++;
      // Newest first; only a few at a time.
      setToasts((prev) => [{ ...toast, id }, ...prev].slice(0, MAX_SHOWN));
      timers.current.set(id, window.setTimeout(() => dismiss(id), SHOW_MS));
      playChime();
      showDesktopAlert(toast.title, toast.body, () => {
        toast.onOpen?.();
        dismiss(id);
      });
    },
    [dismiss]
  );

  // Stop the timers when the screen closes.
  useEffect(() => {
    const all = timers.current;
    return () => all.forEach((t) => window.clearTimeout(t));
  }, []);

  return { toasts, push, dismiss };
}
