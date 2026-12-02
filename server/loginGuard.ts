// Locks an account for a while after too many wrong passwords.
//
// The login rate limit in index.ts counts attempts per IP address. This counts
// them per email address, so someone guessing one account's password from
// many addresses is stopped too. It works the same for emails that have no
// account, so it never shows whether an account exists.
//
// Kept in memory: a server restart clears every lock.

export const MAX_FAILED_LOGINS = 5;
export const LOCK_MS = 15 * 60 * 1000;

type Entry = { failures: number; firstFailure: number; lockedUntil: number };

export class LoginGuard {
  private entries = new Map<string, Entry>();

  constructor(
    private maxFailures = MAX_FAILED_LOGINS,
    private lockMs = LOCK_MS
  ) {}

  // Milliseconds until this account can try again; 0 when it is not locked.
  lockedFor(email: string, now: number): number {
    const entry = this.entries.get(email);
    if (!entry || entry.lockedUntil <= now) return 0;
    return entry.lockedUntil - now;
  }

  // Records a wrong password. Returns how many tries are left before the
  // account is locked (0 = it is now locked).
  recordFailure(email: string, now: number): number {
    this.forgetOld(now);
    let entry = this.entries.get(email);
    // Failures count within one lock period; older ones are forgotten.
    if (!entry || now - entry.firstFailure >= this.lockMs) {
      entry = { failures: 0, firstFailure: now, lockedUntil: 0 };
      this.entries.set(email, entry);
    }
    entry.failures += 1;
    if (entry.failures >= this.maxFailures) {
      entry.lockedUntil = now + this.lockMs;
      entry.failures = 0;
      entry.firstFailure = now;
      return 0;
    }
    return this.maxFailures - entry.failures;
  }

  // A correct password clears the count.
  recordSuccess(email: string): void {
    this.entries.delete(email);
  }

  // Drops entries that no longer matter, so the map cannot grow forever.
  private forgetOld(now: number): void {
    if (this.entries.size < 1000) return;
    for (const [email, entry] of this.entries) {
      if (entry.lockedUntil <= now && now - entry.firstFailure >= this.lockMs) {
        this.entries.delete(email);
      }
    }
  }
}

// The wording for a locked account, rounded up to whole minutes.
export function lockedMessage(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60000));
  return `Too many wrong passwords for this account. Please try again in ${minutes} minute${
    minutes === 1 ? '' : 's'
  }.`;
}
