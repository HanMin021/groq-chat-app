import { describe, expect, it } from 'vitest';
import { LOCK_MS, LoginGuard, MAX_FAILED_LOGINS, lockedMessage } from './loginGuard.js';

describe('login lock', () => {
  it('locks an account after 5 wrong passwords and counts down the tries', () => {
    const guard = new LoginGuard();
    const left = [];
    for (let i = 0; i < MAX_FAILED_LOGINS; i++) left.push(guard.recordFailure('a@x.com', 1000));
    expect(left).toEqual([4, 3, 2, 1, 0]);
    expect(guard.lockedFor('a@x.com', 1000)).toBe(LOCK_MS);
  });

  it('unlocks the account after 15 minutes', () => {
    const guard = new LoginGuard();
    for (let i = 0; i < MAX_FAILED_LOGINS; i++) guard.recordFailure('a@x.com', 0);
    expect(guard.lockedFor('a@x.com', LOCK_MS - 1)).toBe(1);
    expect(guard.lockedFor('a@x.com', LOCK_MS)).toBe(0);
    // A fresh start: one more wrong password does not lock it again.
    expect(guard.recordFailure('a@x.com', LOCK_MS)).toBe(MAX_FAILED_LOGINS - 1);
  });

  it('only locks the account being guessed', () => {
    const guard = new LoginGuard();
    for (let i = 0; i < MAX_FAILED_LOGINS; i++) guard.recordFailure('a@x.com', 0);
    expect(guard.lockedFor('b@x.com', 0)).toBe(0);
  });

  it('clears the count after a correct password', () => {
    const guard = new LoginGuard();
    for (let i = 0; i < MAX_FAILED_LOGINS - 1; i++) guard.recordFailure('a@x.com', 0);
    guard.recordSuccess('a@x.com');
    expect(guard.recordFailure('a@x.com', 0)).toBe(MAX_FAILED_LOGINS - 1);
  });

  it('forgets wrong passwords older than 15 minutes', () => {
    const guard = new LoginGuard();
    for (let i = 0; i < MAX_FAILED_LOGINS - 1; i++) guard.recordFailure('a@x.com', 0);
    expect(guard.recordFailure('a@x.com', LOCK_MS)).toBe(MAX_FAILED_LOGINS - 1);
    expect(guard.lockedFor('a@x.com', LOCK_MS)).toBe(0);
  });

  it('says how many minutes are left, rounded up', () => {
    expect(lockedMessage(LOCK_MS)).toContain('15 minutes');
    expect(lockedMessage(61_000)).toContain('2 minutes');
    expect(lockedMessage(5_000)).toContain('1 minute.');
  });
});
