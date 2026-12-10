// Reply targets (SLA): how soon an agent should send the customer the first
// reply, by severity. Shown on screen only as a countdown; nobody is emailed.

export const REPLY_TARGET_MINUTES = {
  urgent: 60, // 1 hour
  high: 4 * 60, // 4 hours
  medium: 8 * 60, // 8 hours
  low: 24 * 60, // 1 day
} as const;

// An unknown severity gets the slowest target.
export function replyTargetMinutes(severity: string): number {
  return (
    REPLY_TARGET_MINUTES[severity as keyof typeof REPLY_TARGET_MINUTES] ??
    REPLY_TARGET_MINUTES.low
  );
}

export type SlaInput = {
  severity: string;
  status: string;
  created_at: Date;
  first_reply_at: Date | null;
  merged_into?: number | null;
};

export type SlaFields = {
  // The reply target in minutes for this case's severity.
  sla_minutes: number;
  // When the first reply is due. Null once an agent has replied, or when the
  // case is resolved, closed or merged (nothing is waiting any more).
  reply_due_at: Date | null;
  // When an agent first replied, if they have.
  first_reply_at: Date | null;
};

export function slaFor(c: SlaInput): SlaFields {
  const minutes = replyTargetMinutes(c.severity);
  const waiting =
    c.first_reply_at === null &&
    (c.status === 'open' || c.status === 'in_progress') &&
    !c.merged_into;
  return {
    sla_minutes: minutes,
    reply_due_at: waiting ? new Date(new Date(c.created_at).getTime() + minutes * 60_000) : null,
    first_reply_at: c.first_reply_at,
  };
}
