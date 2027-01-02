import { describe, expect, it, vi } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { SignatureRequest } from '@prisma/client';
import {
  encryptSecretEnvelope,
  secretEnvelopeContext,
} from '../common/crypto/secret-envelope.js';
import { SIGNING_URL_SECRET_CONTEXT } from './signature-connection-credentials.js';
import {
  SIGNATURE_REMINDER_MAX,
  SIGNATURE_REMINDER_MIN_INTERVAL_MS,
  SignatureReminderService,
} from './signature-reminder.service.js';

const KEK = Buffer.alloc(32, 3);
const NOW = new Date('2026-12-10T10:00:00Z');

function request(extra: Partial<SignatureRequest> = {}): SignatureRequest {
  return {
    id: 'req-1',
    tenant_id: 'tenant-1',
    kind: 'WORKSHOP_ESTIMATE',
    channel: 'LINK_EMAIL',
    status: 'SENT',
    signing_url_envelope: encryptSecretEnvelope(
      'https://sign.example.com/s/abc',
      secretEnvelopeContext(SIGNING_URL_SECRET_CONTEXT, 'tenant-1', 'req-1'),
      KEK,
    ),
    remind_count: 0,
    last_reminded_at: null,
    ...extra,
  } as SignatureRequest;
}

function create(row: SignatureRequest | null, claimed = 1) {
  const tx = {
    signatureRequest: {
      findFirst: vi.fn().mockResolvedValue(row),
      updateMany: vi.fn().mockResolvedValue({ count: claimed }),
      findFirstOrThrow: vi.fn().mockResolvedValue(row),
    },
  };
  const queueSigningLink = vi.fn().mockResolvedValue('outbox-1');
  const recordEvent = vi.fn();
  const service = new SignatureReminderService(
    { $transaction: (fn: (t: unknown) => unknown) => fn(tx) } as never,
    { requireKek: () => KEK } as never,
    { find: () => ({ queueSigningLink }) } as never,
    { recordEvent } as never,
  );
  const authorize = vi.fn();
  const remind = () =>
    service.remind('req-1', 'tenant-1', authorize, 'u1', NOW);
  return { tx, queueSigningLink, recordEvent, authorize, remind };
}

async function conflictCode(promise: Promise<unknown>): Promise<unknown> {
  const error: unknown = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse();
}

describe('SignatureReminderService (AUT-2733)', () => {
  it('queues the link again as a reminder, counts it and records the event', async () => {
    const { remind, queueSigningLink, tx, recordEvent, authorize } =
      create(request());

    await remind();

    expect(authorize).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'req-1',
        tenant_id: 'tenant-1',
        kind: 'WORKSHOP_ESTIMATE',
      }),
    );
    expect(queueSigningLink).toHaveBeenCalledWith(
      tx,
      expect.anything(),
      expect.objectContaining({ reminder: true, now: NOW }),
    );
    expect(tx.signatureRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { remind_count: { increment: 1 }, last_reminded_at: NOW },
      }),
    );
    expect(recordEvent).toHaveBeenCalledWith(
      tx,
      expect.anything(),
      expect.objectContaining({ type: 'REMINDED' }),
    );
  });

  it('answers 404 for a request of another tenant', async () => {
    const { remind } = create(null);

    await expect(remind()).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses a tablet request', async () => {
    const { remind } = create(request({ channel: 'TABLET' }));

    expect(await conflictCode(remind())).toMatchObject({
      code: 'SIGNATURE_REMINDER_NOT_POSSIBLE',
    });
  });

  it('refuses a request that is not open any more', async () => {
    const { remind } = create(request({ status: 'SIGNED' }));

    expect(await conflictCode(remind())).toMatchObject({
      code: 'SIGNATURE_REMINDER_NOT_POSSIBLE',
    });
  });

  it('refuses a fourth reminder', async () => {
    const { remind, queueSigningLink } = create(
      request({ remind_count: SIGNATURE_REMINDER_MAX }),
    );

    expect(await conflictCode(remind())).toMatchObject({
      code: 'SIGNATURE_REMINDER_LIMIT',
    });
    expect(queueSigningLink).not.toHaveBeenCalled();
  });

  it('refuses a reminder within 24 hours of the last one', async () => {
    const { remind } = create(
      request({
        remind_count: 1,
        last_reminded_at: new Date(
          NOW.getTime() - SIGNATURE_REMINDER_MIN_INTERVAL_MS + 1,
        ),
      }),
    );

    expect(await conflictCode(remind())).toMatchObject({
      code: 'SIGNATURE_REMINDER_TOO_SOON',
    });
  });

  it('refuses when a concurrent reminder claimed the slot first', async () => {
    const { remind } = create(request(), 0);

    expect(await conflictCode(remind())).toMatchObject({
      code: 'SIGNATURE_REMINDER_TOO_SOON',
    });
  });
});
