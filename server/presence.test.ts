import { describe, expect, it } from 'vitest';
import { CasePresence, VIEWING_TTL_MS } from './presence.js';

describe('CasePresence', () => {
  it('lists the agents viewing a case, and says when someone new arrives', () => {
    const p = new CasePresence();
    expect(p.see(5, 1, 'a@example.com', 0)).toBe(true);
    expect(p.see(5, 2, 'b@example.com', 100)).toBe(true);
    // A heartbeat from someone already there is not news.
    expect(p.see(5, 1, 'a@example.com', 5000)).toBe(false);
    expect(p.viewers(5, 6000).map((v) => v.email)).toEqual(['a@example.com', 'b@example.com']);
    expect(p.viewers(6, 6000)).toEqual([]);
  });

  it('removes an agent who leaves', () => {
    const p = new CasePresence();
    p.see(5, 1, 'a@example.com', 0);
    expect(p.leave(5, 1)).toBe(true);
    expect(p.leave(5, 1)).toBe(false);
    expect(p.viewers(5, 0)).toEqual([]);
  });

  it('hides and then forgets agents who stop checking in', () => {
    const p = new CasePresence();
    p.see(5, 1, 'a@example.com', 0);
    p.see(5, 2, 'b@example.com', 30_000);
    const later = VIEWING_TTL_MS + 1;
    expect(p.viewers(5, later).map((v) => v.userId)).toEqual([2]);
    expect(p.expire(later)).toEqual([5]);
    expect(p.expire(later)).toEqual([]);
    // Coming back after timing out counts as arriving again.
    expect(p.see(5, 1, 'a@example.com', later)).toBe(true);
  });

  it('forgets a case once nobody is viewing it', () => {
    const p = new CasePresence();
    p.see(7, 1, 'a@example.com', 0);
    expect(p.expire(VIEWING_TTL_MS * 2)).toEqual([7]);
    expect(p.viewers(7, VIEWING_TTL_MS * 2)).toEqual([]);
  });
});
