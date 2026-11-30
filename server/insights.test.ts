import { describe, expect, it } from 'vitest';
import { addDays, buildDailySeries, localDay } from './insights.js';
import {
  caseRatingSchema,
  insightsQuerySchema,
  messageFeedbackSchema,
} from './validation.js';

describe('localDay (counting days in the viewer’s time zone)', () => {
  it('moves late-evening UTC times to the next day in Malaysia (UTC+8)', () => {
    expect(localDay(new Date('2026-11-30T17:00:00Z'), 480)).toBe('2026-12-01');
  });

  it('keeps the UTC day when the offset is 0', () => {
    expect(localDay(new Date('2026-11-30T17:00:00Z'), 0)).toBe('2026-11-30');
  });
});

describe('addDays', () => {
  it('crosses month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});

describe('buildDailySeries', () => {
  it('has one entry per day, oldest first, with 0 for quiet days', () => {
    expect(
      buildDailySeries(
        [
          { day: '2026-11-28', count: 2 },
          { day: '2026-11-30', count: 5 },
        ],
        4,
        '2026-11-30'
      )
    ).toEqual([
      { day: '2026-11-27', count: 0 },
      { day: '2026-11-28', count: 2 },
      { day: '2026-11-29', count: 0 },
      { day: '2026-11-30', count: 5 },
    ]);
  });
});

describe('feedback and insights input rules', () => {
  it('accepts thumbs up, down, or taking the vote back', () => {
    for (const rating of [1, -1, null]) {
      expect(messageFeedbackSchema.safeParse({ rating }).success).toBe(true);
    }
    expect(messageFeedbackSchema.safeParse({ rating: 2 }).success).toBe(false);
  });

  it('accepts 1 to 5 stars only', () => {
    expect(caseRatingSchema.safeParse({ rating: 5, comment: ' Great ' }).data).toEqual({
      rating: 5,
      comment: 'Great',
    });
    expect(caseRatingSchema.safeParse({ rating: 0 }).success).toBe(false);
    expect(caseRatingSchema.safeParse({ rating: 3.5 }).success).toBe(false);
  });

  it('allows only 7, 30 or 90 days and a sensible time zone', () => {
    expect(insightsQuerySchema.parse({ days: '7', tz: '480' })).toEqual({ days: 7, tz: 480 });
    expect(insightsQuerySchema.parse({})).toEqual({ days: 30, tz: 0 });
    expect(insightsQuerySchema.safeParse({ days: '365' }).success).toBe(false);
    expect(insightsQuerySchema.safeParse({ tz: '9999' }).success).toBe(false);
  });
});
