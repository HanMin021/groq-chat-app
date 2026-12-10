// Reply targets (SLA) on screen: how long until an agent should send the
// customer the first reply. The targets themselves are set on the server
// (server/sla.ts); here we only count down.

export type SlaLevel = 'ok' | 'soon' | 'overdue';

// "45m", "2h 15m", "1d 3h".
export function formatDuration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`;
}

// The countdown for a case still waiting for its first reply, or null.
// "Soon" = less than a quarter of the target time is left.
export function replyCountdown(
  c: { reply_due_at: string | null; sla_minutes: number },
  now: number
): { level: SlaLevel; text: string; title: string } | null {
  if (!c.reply_due_at) return null;
  const due = new Date(c.reply_due_at).getTime();
  const left = due - now;
  const target = formatDuration(c.sla_minutes * 60000);
  const title = `First reply target: ${target}. Due ${new Date(due).toLocaleString()}.`;
  if (left <= 0) {
    return { level: 'overdue', text: `Reply overdue by ${formatDuration(-left)}`, title };
  }
  const level: SlaLevel = left <= c.sla_minutes * 60000 * 0.25 ? 'soon' : 'ok';
  return { level, text: `Reply due in ${formatDuration(left)}`, title };
}

// For the case screen after the first reply: "Replied in 35m (target 1h)".
export function firstReplySummary(c: {
  created_at: string;
  first_reply_at: string | null;
  sla_minutes: number;
}): { onTime: boolean; text: string } | null {
  if (!c.first_reply_at) return null;
  const took = new Date(c.first_reply_at).getTime() - new Date(c.created_at).getTime();
  return {
    onTime: took <= c.sla_minutes * 60000,
    text: `Replied in ${formatDuration(took)} (target ${formatDuration(c.sla_minutes * 60000)})`,
  };
}

export const SLA_CHIP: Record<SlaLevel, string> = {
  ok: 'border-sky-300/60 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  soon: 'border-amber-400/70 bg-amber-500/15 text-amber-700 dark:text-amber-300',
  overdue:
    'border-rose-400/70 bg-rose-500/15 text-rose-700 shadow-[0_0_12px_-3px_rgba(244,63,94,0.7)] dark:text-rose-300',
};
