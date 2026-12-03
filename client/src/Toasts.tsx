import { useState } from 'react';
import type { Toast } from './useToasts';
import {
  askForDesktopAlerts,
  desktopAlertState,
  isSoundOn,
  setSoundOn,
} from './alerts';

// The pop-up alerts from useToasts, stacked in the bottom-right corner.
export default function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: Toast[];
  onDismiss: (id: number) => void;
}) {
  const [sound, setSound] = useState(isSoundOn);
  const [desktop, setDesktop] = useState(desktopAlertState);
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-3 bottom-3 z-50 flex flex-col items-end gap-2 sm:inset-x-auto sm:right-5 sm:bottom-5"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          className="toast-in pointer-events-auto relative w-full overflow-hidden rounded-2xl border border-rose-300/60 bg-white/95 py-3 pr-3 pl-4 shadow-[0_18px_40px_-16px_rgba(244,63,94,0.55)] backdrop-blur sm:w-80 dark:border-rose-400/30 dark:bg-slate-900/95"
        >
          <span
            aria-hidden="true"
            className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-rose-400 to-pink-500"
          />
          <div className="flex items-start gap-3">
            <span aria-hidden="true" className="relative mt-0.5 flex h-2.5 w-2.5 shrink-0">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-75" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-rose-500" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">{t.title}</p>
              <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">{t.body}</p>
              {t.onOpen && (
                <button
                  type="button"
                  onClick={() => {
                    t.onOpen?.();
                    onDismiss(t.id);
                  }}
                  className="mt-2 rounded-lg bg-gradient-to-r from-rose-500 to-pink-500 px-3 py-1 text-xs font-semibold text-white shadow-[0_6px_16px_-8px_rgba(244,63,94,0.9)] transition hover:brightness-110"
                >
                  Open →
                </button>
              )}
              <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] font-medium">
                <button
                  type="button"
                  onClick={() => {
                    setSoundOn(!sound);
                    setSound(!sound);
                  }}
                  aria-pressed={sound}
                  className="text-slate-500 transition hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
                >
                  {sound ? '🔈 Sound on' : '🔇 Sound off'}
                </button>
                {desktop === 'default' && (
                  <button
                    type="button"
                    onClick={async () => setDesktop(await askForDesktopAlerts())}
                    className="text-rose-600 transition hover:text-rose-800 dark:text-rose-300 dark:hover:text-rose-100"
                  >
                    🖥 Turn on desktop alerts
                  </button>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              aria-label="Close"
              className="rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
            >
              ✕
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
