import { describe, expect, it } from 'vitest';
import { replyTargetMinutes, slaFor } from './sla.js';

const created = new Date('2026-12-10T08:00:00Z');

describe('replyTargetMinutes', () => {
  it('gives faster targets to more severe cases', () => {
    expect(replyTargetMinutes('urgent')).toBe(60);
    expect(replyTargetMinutes('high')).toBe(240);
    expect(replyTargetMinutes('medium')).toBe(480);
    expect(replyTargetMinutes('low')).toBe(1440);
  });

  it('treats an unknown severity as low', () => {
    expect(replyTargetMinutes('whatever')).toBe(1440);
  });
});

describe('slaFor', () => {
  it('sets the due time from when the case was opened', () => {
    const sla = slaFor({ severity: 'urgent', status: 'open', created_at: created, first_reply_at: null });
    expect(sla.sla_minutes).toBe(60);
    expect(sla.reply_due_at?.toISOString()).toBe('2026-12-10T09:00:00.000Z');
  });

  it('is still due while in progress with no reply yet', () => {
    const sla = slaFor({ severity: 'high', status: 'in_progress', created_at: created, first_reply_at: null });
    expect(sla.reply_due_at?.toISOString()).toBe('2026-12-10T12:00:00.000Z');
  });

  it('stops counting once an agent has replied', () => {
    const replied = new Date('2026-12-10T08:30:00Z');
    const sla = slaFor({ severity: 'urgent', status: 'open', created_at: created, first_reply_at: replied });
    expect(sla.reply_due_at).toBeNull();
    expect(sla.first_reply_at).toBe(replied);
  });

  it('stops counting for resolved, closed and merged cases', () => {
    for (const status of ['resolved', 'closed']) {
      expect(slaFor({ severity: 'low', status, created_at: created, first_reply_at: null }).reply_due_at).toBeNull();
    }
    expect(
      slaFor({ severity: 'low', status: 'open', created_at: created, first_reply_at: null, merged_into: 4 })
        .reply_due_at
    ).toBeNull();
  });
});
