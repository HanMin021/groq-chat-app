import { describe, expect, it } from 'vitest';
import { hashSecret, mayEmailReset, newResetSecret, resetLink } from './passwordReset.js';
import { passwordResetEmail } from './notify.js';
import { resetPasswordSchema } from './validation.js';

describe('password reset links', () => {
  it('uses long random secrets and stores only their hash', () => {
    const a = newResetSecret();
    expect(a.length).toBeGreaterThanOrEqual(43);
    expect(newResetSecret()).not.toBe(a);
    expect(hashSecret(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSecret(a)).toBe(hashSecret(a));
    expect(hashSecret(a)).not.toContain(a);
  });

  it('links to the website with the secret', () => {
    expect(resetLink('http://localhost:5173/', 'abc_DEF-1')).toBe('http://localhost:5173/?reset=abc_DEF-1');
  });

  it('sends at most one email per address every 2 minutes', () => {
    const sent = new Map<string, number>();
    expect(mayEmailReset('a@x.com', 0, sent)).toBe(true);
    expect(mayEmailReset('a@x.com', 60_000, sent)).toBe(false);
    expect(mayEmailReset('b@x.com', 60_000, sent)).toBe(true);
    expect(mayEmailReset('a@x.com', 120_000, sent)).toBe(true);
  });

  it('builds an email with the link and how long it lasts', () => {
    const email = passwordResetEmail('a@x.com', 'http://site/?reset=s3cret', 30);
    expect(email.subject).toBe('Reset your password');
    expect(email.text).toContain('http://site/?reset=s3cret');
    expect(email.html).toContain('href="http://site/?reset=s3cret"');
    expect(email.text).toContain('30 minutes');
  });

  it('asks for the same password rules as signing up', () => {
    expect(resetPasswordSchema.safeParse({ token: 'x'.repeat(43), password: 'short' }).success).toBe(false);
    expect(resetPasswordSchema.safeParse({ token: 'x'.repeat(43), password: 'long enough' }).success).toBe(true);
    expect(resetPasswordSchema.safeParse({ token: 'x', password: 'long enough' }).success).toBe(false);
  });
});
