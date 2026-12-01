import { describe, expect, it } from 'vitest';
import {
  REPLY_EMAIL_GAP_MS,
  agentReplyEmail,
  caseAssignedEmail,
  caseStatusEmail,
  caseLink,
  customerReplyEmail,
  escapeHtml,
  shouldEmailReply,
  urgentUnassignedEmail,
  type CaseForEmail,
} from './notify.js';

const aCase: CaseForEmail = {
  id: 12,
  title: 'One-way audio on calls',
  severity: 'high',
  category: 'audio',
  status: 'open',
  assignedEmail: 'agent@example.com',
  customerEmail: 'customer@example.com',
};

describe('agent emails', () => {
  it('builds the "assigned to you" email with a link to the case', () => {
    const email = caseAssignedEmail('agent@example.com', aCase, 'http://localhost:5173/');
    expect(email.to).toBe('agent@example.com');
    expect(email.subject).toBe('Case #12 assigned to you: One-way audio on calls');
    expect(email.text).toContain('Severity: High');
    expect(email.text).toContain('Category: Audio & call quality');
    expect(email.text).toContain('http://localhost:5173/?case=12');
    expect(email.html).toContain('href="http://localhost:5173/?case=12"');
  });

  it('marks urgent cases in the subject', () => {
    expect(
      caseAssignedEmail('a@example.com', { ...aCase, severity: 'urgent' }, 'http://x').subject
    ).toMatch(/^\[URGENT\] /);
    expect(urgentUnassignedEmail('a@example.com', aCase, 'http://x').subject).toMatch(
      /^\[URGENT\] Unassigned case #12/
    );
  });

  it('has its own subject for customer replies', () => {
    expect(customerReplyEmail('a@example.com', aCase, 'http://x').subject).toBe(
      'Customer replied on case #12: One-way audio on calls'
    );
  });

  it('never lets a customer-written title become HTML', () => {
    const email = caseAssignedEmail(
      'a@example.com',
      { ...aCase, title: '<img src=x onerror=alert(1)> "help"' },
      'http://x'
    );
    expect(email.html).not.toContain('<img');
    expect(email.html).toContain('&lt;img src=x onerror=alert(1)&gt; &quot;help&quot;');
  });

  it('escapes all the HTML special characters', () => {
    expect(escapeHtml(`<a href="x">Tom & Jerry's</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/a&gt;'
    );
  });

  it('builds the case link with or without a trailing slash', () => {
    expect(caseLink('https://support.example.com', 5)).toBe('https://support.example.com/?case=5');
    expect(caseLink('https://support.example.com//', 5)).toBe('https://support.example.com/?case=5');
  });
});

describe('customer emails', () => {
  it('tells the customer the new status, with a link to the case', () => {
    const email = caseStatusEmail(
      'customer@example.com',
      { ...aCase, status: 'in_progress' },
      'http://localhost:5173'
    );
    expect(email.to).toBe('customer@example.com');
    expect(email.subject).toBe('Your case #12 is now In progress: One-way audio on calls');
    expect(email.text).toContain('A support agent is now working on your case.');
    expect(email.text).toContain('Status: In progress');
    expect(email.text).toContain('http://localhost:5173/?case=12');
    expect(email.text).toContain('because you opened this support case');
  });

  it('asks the customer to reply if a resolved case is not fixed', () => {
    const email = caseStatusEmail('c@example.com', { ...aCase, status: 'resolved' }, 'http://x');
    expect(email.subject).toBe('Your case #12 is now Resolved: One-way audio on calls');
    expect(email.text).toContain('If the problem is not fixed, reply on the case');
  });

  it('does not show agents-only details to the customer', () => {
    const email = agentReplyEmail('c@example.com', aCase, 'http://x');
    expect(email.subject).toBe('New reply on your case #12: One-way audio on calls');
    expect(email.text).not.toContain('Severity');
    expect(email.text).not.toContain('support agent.\n'); // not the agent footer
    expect(email.html).not.toContain('agent@example.com');
  });

  it('never lets a customer-written title become HTML', () => {
    const email = caseStatusEmail('c@example.com', { ...aCase, title: '<b>x</b>' }, 'http://x');
    expect(email.html).not.toContain('<b>x</b>');
  });
});

describe('shouldEmailReply (no inbox flooding)', () => {
  it('sends at most one reply email per case in the waiting time', () => {
    const sent = new Map<number, number>();
    expect(shouldEmailReply(1, 0, sent)).toBe(true);
    expect(shouldEmailReply(1, 60_000, sent)).toBe(false);
    expect(shouldEmailReply(2, 60_000, sent)).toBe(true); // another case is separate
    expect(shouldEmailReply(1, REPLY_EMAIL_GAP_MS, sent)).toBe(true);
  });
});
