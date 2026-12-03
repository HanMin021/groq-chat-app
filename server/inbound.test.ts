import { beforeEach, describe, expect, it, vi } from 'vitest';
import { acceptedFiles, handleInboundEmail, MAX_REPLY_LENGTH, type InboundDeps, type InboundEmail } from './inbound.js';
import { retryWait, MAX_ATTEMPTS } from './outbox.js';
import {
  caseFromReference,
  caseFromReplyAddress,
  caseMessageId,
  caseReplyAddress,
  newReplyText,
  sameMailbox,
} from './replyAddress.js';

beforeEach(() => {
  process.env.JWT_SECRET = 'test-secret-for-reply-addresses';
  delete process.env.INBOUND_SECRET;
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('reply addresses', () => {
  it('builds an address on the support mailbox with the case and a code', () => {
    const address = caseReplyAddress(12, 'support@example.com')!;
    expect(address).toMatch(/^support\+case-12-[0-9a-f]{12}@example\.com$/);
    expect(caseFromReplyAddress(address)).toBe(12);
  });

  it('keeps the mailbox name when it already has a +tag', () => {
    expect(caseReplyAddress(5, 'me+agent@gmail.com')).toMatch(/^me\+case-5-[0-9a-f]{12}@gmail\.com$/);
  });

  it('is off when there is no support mailbox', () => {
    expect(caseReplyAddress(12, '')).toBeUndefined();
  });

  it('rejects a guessed or changed code', () => {
    const address = caseReplyAddress(12, 'support@example.com')!;
    // Same code, different case number.
    expect(caseFromReplyAddress(address.replace('case-12-', 'case-13-'))).toBeNull();
    expect(caseFromReplyAddress('support+case-12-000000000000@example.com')).toBeNull();
    expect(caseFromReplyAddress('support@example.com')).toBeNull();
  });

  it('puts the same code in a Message-ID, each one unique', () => {
    const a = caseMessageId(12, 'support@example.com');
    expect(a).toMatch(/^<case-12-[0-9a-f]{12}\.[0-9a-f-]{36}@example\.com>$/);
    expect(a).not.toBe(caseMessageId(12, 'support@example.com'));
    expect(caseFromReference(a)).toBe(12);
    expect(caseFromReference(`<other@x.com> ${a}`)).toBe(12);
    expect(caseFromReference(a.replace('case-12-', 'case-13-'))).toBeNull();
  });

  it('changes every code when the secret changes', () => {
    const address = caseReplyAddress(12, 'support@example.com')!;
    process.env.JWT_SECRET = 'another-secret';
    expect(caseFromReplyAddress(address)).toBeNull();
  });
});

describe('same mailbox', () => {
  it('ignores letter case and +tags', () => {
    expect(sameMailbox('Me@Gmail.com', 'me+customer2@gmail.com')).toBe(true);
    expect(sameMailbox('me@gmail.com', 'someone@gmail.com')).toBe(false);
    expect(sameMailbox('me@gmail.com', 'me@other.com')).toBe(false);
  });
});

describe('reply text', () => {
  it('drops the quoted email below a Gmail reply', () => {
    const text = [
      'Thanks, it works now!',
      '',
      'On Wed, 2 Dec 2026 at 10:00, Avaya Support <support@example.com> wrote:',
      '> A support agent has replied on your case.',
      '> Case #12',
    ].join('\n');
    expect(newReplyText(text)).toBe('Thanks, it works now!');
  });

  it('handles the "wrote:" line wrapped over two lines', () => {
    const text = 'Still broken.\n\nOn Wed, 2 Dec 2026 at 10:00, Avaya Support <\nsupport@example.com> wrote:\n> old';
    expect(newReplyText(text)).toBe('Still broken.');
  });

  it('drops an Outlook original message', () => {
    const text = 'Yes please.\r\n\r\n-----Original Message-----\r\nFrom: Support\r\nOld text';
    expect(newReplyText(text)).toBe('Yes please.');
    const outlook = 'Done.\n\nFrom: Avaya Support <support@example.com>\nSent: Wednesday\nOld';
    expect(newReplyText(outlook)).toBe('Done.');
  });

  it('keeps a reply that has no quote, including several paragraphs', () => {
    expect(newReplyText('Line one.\n\nLine two.')).toBe('Line one.\n\nLine two.');
  });

  it('keeps a sentence that only starts with "On"', () => {
    expect(newReplyText('On Monday the calls dropped again.')).toBe(
      'On Monday the calls dropped again.'
    );
  });
});

describe('retry waits', () => {
  it('waits longer after each failure, then gives up', () => {
    expect([1, 2, 3, 4].map((n) => retryWait(n)! / 60000)).toEqual([1, 5, 15, 60]);
    expect(retryWait(MAX_ATTEMPTS)).toBeNull();
  });
});

describe('handling a reply email', () => {
  type Stored = { caseId: number; customerId: number; body: string };
  let added: Stored[];
  let recorded: Map<string, string>;
  let notified: number[];
  let status: string;
  let deps: InboundDeps;

  beforeEach(() => {
    added = [];
    recorded = new Map();
    notified = [];
    status = 'in_progress';
    deps = {
      alreadyHandled: async (id) => recorded.has(id),
      record: async (id, _caseId, result) => {
        recorded.set(id, result);
      },
      getCase: async (caseId) =>
        caseId === 12 ? { customerId: 2, customerEmail: 'me+customer2@gmail.com', status } : null,
      addMessage: async (caseId, customerId, body) => {
        added.push({ caseId, customerId, body });
      },
      notifyAgent: (caseId) => notified.push(caseId),
    };
  });

  function reply(overrides: Partial<InboundEmail> = {}): InboundEmail {
    return {
      messageId: `<${Math.random()}@mail.gmail.com>`,
      from: 'me@gmail.com',
      recipients: [caseReplyAddress(12, 'me@gmail.com')!],
      references: [],
      text: 'Thanks, that fixed it.\n\nOn Wed, 2 Dec 2026, Support <x@y.com> wrote:\n> old',
      autoSubmitted: false,
      ...overrides,
    };
  }

  it('adds the reply to the case as the customer and tells the agent', async () => {
    expect(await handleInboundEmail(reply(), deps)).toBe('added');
    expect(added).toEqual([{ caseId: 12, customerId: 2, body: 'Thanks, that fixed it.' }]);
    expect(notified).toEqual([12]);
  });

  it('adds the same email only once', async () => {
    const mail = reply();
    await handleInboundEmail(mail, deps);
    expect(await handleInboundEmail(mail, deps)).toBe('already-handled');
    expect(added).toHaveLength(1);
  });

  it('accepts a reply sent elsewhere that answers one of our case emails', async () => {
    // Gmail: replying to an email from your own address goes to its recipient.
    const mail = reply({
      recipients: ['me+customer2@gmail.com'],
      references: [caseMessageId(12, 'me@gmail.com')],
    });
    expect(await handleInboundEmail(mail, deps)).toBe('added');
    expect(added[0]!.caseId).toBe(12);
  });

  it('refuses a reply whose In-Reply-To has a wrong code', async () => {
    const mail = reply({
      recipients: ['me+customer2@gmail.com'],
      references: ['<case-12-000000000000.abc@gmail.com>'],
    });
    expect(await handleInboundEmail(mail, deps)).toBe('bad-code');
    expect(added).toHaveLength(0);
  });

  it('ignores mail that is not sent to a reply address', async () => {
    expect(await handleInboundEmail(reply({ recipients: ['me@gmail.com'] }), deps)).toBe(
      'not-a-reply'
    );
    expect(recorded.size).toBe(0);
  });

  it('refuses a reply address with a wrong code', async () => {
    const mail = reply({ recipients: ['me+case-12-000000000000@gmail.com'] });
    expect(await handleInboundEmail(mail, deps)).toBe('bad-code');
    expect(added).toHaveLength(0);
  });

  it('refuses a reply from someone other than the customer', async () => {
    expect(await handleInboundEmail(reply({ from: 'stranger@example.com' }), deps)).toBe(
      'wrong-sender'
    );
    expect(added).toHaveLength(0);
  });

  it('refuses a reply on a closed case', async () => {
    status = 'closed';
    expect(await handleInboundEmail(reply(), deps)).toBe('case-closed');
    expect(added).toHaveLength(0);
  });

  it('ignores automatic replies such as out-of-office', async () => {
    expect(await handleInboundEmail(reply({ autoSubmitted: true }), deps)).toBe('automatic');
    expect(added).toHaveLength(0);
  });

  it('ignores a reply with only the quoted email', async () => {
    const mail = reply({ text: 'On Wed, 2 Dec 2026, Support <x@y.com> wrote:\n> old' });
    expect(await handleInboundEmail(mail, deps)).toBe('empty');
  });

  it('shortens a very long reply to the message limit', async () => {
    await handleInboundEmail(reply({ text: 'a'.repeat(5000) }), deps);
    expect(added[0]!.body).toHaveLength(MAX_REPLY_LENGTH);
  });
});

describe('files attached to email replies', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2]);

  it('keeps allowed files and leaves out signature pictures and unsafe files', () => {
    const files = acceptedFiles([
      { fileName: 'screen.png', data: png, inline: false },
      { fileName: 'logo.png', data: png, inline: true },
      { fileName: 'virus.exe', data: Buffer.from('MZ'), inline: false },
    ]);
    expect(files.map((f) => f.fileName)).toEqual(['screen.png']);
    expect(files[0]!.contentType).toBe('image/png');
  });

  it('keeps at most 5 files', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ fileName: `${i}.txt`, data: Buffer.from('x'), inline: false }));
    expect(acceptedFiles(many)).toHaveLength(5);
  });

  it('adds a reply to a merged duplicate to the case it was merged into', async () => {
    const added: number[] = [];
    const recordedFor: (number | null)[] = [];
    const deps: InboundDeps = {
      alreadyHandled: async () => false,
      record: async (_id, caseId) => {
        recordedFor.push(caseId);
      },
      getCase: async (caseId) =>
        caseId === 18
          ? { customerId: 2, customerEmail: 'me+customer2@gmail.com', status: 'closed', mergedInto: 17 }
          : caseId === 17
            ? { customerId: 2, customerEmail: 'me+customer2@gmail.com', status: 'open', mergedInto: null }
            : null,
      addMessage: async (caseId) => {
        added.push(caseId);
      },
      notifyAgent: () => {},
    };
    const result = await handleInboundEmail(
      {
        messageId: '<to-merged@mail>',
        from: 'me@gmail.com',
        recipients: [caseReplyAddress(18, 'me@gmail.com')!],
        references: [],
        text: 'Still broken',
        autoSubmitted: false,
      },
      deps
    );
    expect(result).toBe('added');
    expect(added).toEqual([17]);
    expect(recordedFor).toEqual([17]);
  });

  it('adds a reply that has only a file', async () => {
    const added: { body: string; files: number }[] = [];
    const deps: InboundDeps = {
      alreadyHandled: async () => false,
      record: async () => {},
      getCase: async () => ({ customerId: 2, customerEmail: 'me+customer2@gmail.com', status: 'open' }),
      addMessage: async (_c, _u, body, files) => {
        added.push({ body, files: files.length });
      },
      notifyAgent: () => {},
    };
    const result = await handleInboundEmail(
      {
        messageId: '<file-only@mail>',
        from: 'me@gmail.com',
        recipients: [caseReplyAddress(12, 'me@gmail.com')!],
        references: [],
        text: 'On Wed, 2 Dec 2026, Support <x@y.com> wrote:\n> old',
        autoSubmitted: false,
        attachments: [{ fileName: 'screen.png', data: png, inline: false }],
      },
      deps
    );
    expect(result).toBe('added');
    expect(added).toEqual([{ body: '', files: 1 }]);
  });
});
