import { replyCountdown, SLA_CHIP } from './sla';

// "⏱ Reply due in 2h 15m": amber when time is nearly up, red once overdue.
// Shows nothing when the case is not waiting for a first reply.
export default function SlaBadge({
  c,
  now,
}: {
  c: { reply_due_at: string | null; sla_minutes: number };
  now: number;
}) {
  const countdown = replyCountdown(c, now);
  if (!countdown) return null;
  return (
    <span
      title={countdown.title}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-px text-[11px] font-medium whitespace-nowrap ${SLA_CHIP[countdown.level]}`}
    >
      <span aria-hidden="true">{countdown.level === 'overdue' ? '⚠️' : '⏱'}</span>
      {countdown.text}
    </span>
  );
}
