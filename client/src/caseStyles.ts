// Shared look for cases on the agent dashboard: labels, colours and times.

export const STATUS_LABEL: Record<string, string> = {
  open: 'Open',
  in_progress: 'In progress',
  resolved: 'Resolved',
  closed: 'Closed',
};

// A small coloured dot for each status.
export const STATUS_DOT: Record<string, string> = {
  open: 'bg-sky-400',
  in_progress: 'bg-violet-400',
  resolved: 'bg-emerald-400',
  closed: 'bg-slate-400',
};

// Outlined, softly glowing chips for severity.
export const SEVERITY_CHIP: Record<string, string> = {
  urgent:
    'border-red-400/60 bg-red-500/10 text-red-600 shadow-[0_0_14px_-2px_rgba(239,68,68,0.55)] dark:text-red-300',
  high: 'border-orange-400/60 bg-orange-500/10 text-orange-600 dark:text-orange-300',
  medium: 'border-amber-400/60 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  low: 'border-slate-400/50 bg-slate-500/10 text-slate-600 dark:text-slate-300',
};

// The coloured bar down the left edge of a case card.
export const SEVERITY_BAR: Record<string, string> = {
  urgent: 'bg-gradient-to-b from-red-500 to-rose-400',
  high: 'bg-gradient-to-b from-orange-500 to-amber-400',
  medium: 'bg-gradient-to-b from-amber-400 to-yellow-300',
  low: 'bg-gradient-to-b from-slate-400 to-slate-300 dark:from-slate-500 dark:to-slate-600',
};

// "5m ago", "3h ago", "2d ago", or the date for anything older than a month.
export function timeAgo(iso: string, now: number): string {
  const seconds = Math.round((now - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}
