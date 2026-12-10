import { useEffect, useState } from 'react';
import { getCaseHistory, type HistoryItem } from './api';
import { onLiveEvent } from './live';
import { STATUS_LABEL } from './caseStyles';
import { categoryLabel } from './categories';

// The History tab: everything that happened on a case, newest first.
// Loads the first time the tab is opened, then keeps itself up to date.

function describe(item: HistoryItem): { icon: string; title: string; text?: string } {
  const who =
    item.actor === null
      ? 'Automatically'
      : item.actor_role === 'customer'
        ? `Customer (${item.actor})`
        : item.actor;
  const [from, to] = (item.detail ?? '').split('>');
  switch (item.kind) {
    case 'created':
      return { icon: '🆕', title: `${who} opened the case`, text: item.detail ?? undefined };
    case 'status':
      return {
        icon: '🔄',
        title: `${who} changed the status from ${STATUS_LABEL[from!] ?? from} to ${STATUS_LABEL[to!] ?? to}`,
      };
    case 'category':
      return {
        icon: '🏷',
        title: `${who} changed the category from ${categoryLabel(from!)} to ${categoryLabel(to!)}`,
      };
    case 'assigned':
      return item.detail
        ? {
            icon: '👤',
            title:
              item.actor === null
                ? `Assigned automatically to ${item.detail}`
                : item.actor === item.detail
                  ? `${who} took the case`
                  : `${who} assigned the case to ${item.detail}`,
          }
        : { icon: '👤', title: `${who} unassigned the case` };
    case 'rated':
      return {
        icon: '⭐',
        title: `Customer rated the help ${item.detail} out of 5`,
      };
    case 'note':
      return { icon: '🔒', title: `${who} added an internal note`, text: item.detail ?? undefined };
    case 'tags':
      return item.detail
        ? {
            icon: '🔖',
            title: `${who} changed the tags to ${item.detail
              .split(',')
              .map((t) => `#${t}`)
              .join(', ')}`,
          }
        : { icon: '🔖', title: `${who} removed all tags` };
    case 'merged_into':
      return { icon: '🔀', title: `${who} merged this case into case #${item.detail}` };
    case 'merged_in': {
      // "18:Title of case 18"
      const colon = (item.detail ?? '').indexOf(':');
      const id = colon > 0 ? item.detail!.slice(0, colon) : item.detail;
      const title = colon > 0 ? item.detail!.slice(colon + 1) : undefined;
      return {
        icon: '🔀',
        title: `${who} merged case #${id} into this case (its messages, files and notes are now here)`,
        text: title || undefined,
      };
    }
    case 'message': {
      const files = item.files > 0 ? ` with ${item.files} ${item.files === 1 ? 'file' : 'files'}` : '';
      return {
        icon: item.actor_role === 'customer' ? '💬' : '↩️',
        title:
          item.actor_role === 'customer'
            ? `Customer sent a message${files}`
            : `${who} replied${files}`,
        text: item.detail || undefined,
      };
    }
  }
}

export default function CaseHistory({
  token,
  caseId,
  active,
}: {
  token: string;
  caseId: number;
  active: boolean;
}) {
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  const [error, setError] = useState('');
  const [opened, setOpened] = useState(false);

  if (active && !opened) setOpened(true);

  useEffect(() => {
    if (!opened) return;
    let cancelled = false;
    function load() {
      getCaseHistory(token, caseId)
        .then((h) => {
          if (!cancelled) {
            setItems(h);
            setError('');
          }
        })
        .catch((err) => {
          if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load the history');
        });
    }
    load();
    const stop = onLiveEvent(token, (e) => {
      if (e.caseId === caseId && (e.kind === 'case' || e.kind === 'notes')) load();
    });
    return () => {
      cancelled = true;
      stop();
    };
  }, [opened, token, caseId]);

  if (error) {
    return (
      <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
        {error}
      </p>
    );
  }
  if (items === null) {
    return <p className="text-sm text-slate-400">Loading history...</p>;
  }

  const newestFirst = [...items].reverse();
  return (
    <ol className="relative space-y-4 border-l border-slate-200 pl-5 dark:border-white/10">
      {newestFirst.map((item, i) => {
        const d = describe(item);
        return (
          <li key={`${item.kind}-${item.at}-${i}`} className="relative">
            <span
              aria-hidden="true"
              className="absolute top-0 -left-[1.95rem] flex h-6 w-6 items-center justify-center rounded-full border border-slate-200 bg-white text-xs shadow-sm dark:border-white/10 dark:bg-slate-900"
            >
              {d.icon}
            </span>
            <p className="text-sm font-medium text-slate-800 dark:text-slate-100">{d.title}</p>
            {d.text && (
              <p className="mt-0.5 line-clamp-2 text-xs break-words text-slate-500 dark:text-slate-400">
                “{d.text}”
              </p>
            )}
            <p className="mt-0.5 text-[11px] text-slate-400" title={new Date(item.at).toISOString()}>
              {new Date(item.at).toLocaleString()}
            </p>
          </li>
        );
      })}
    </ol>
  );
}
