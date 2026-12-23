import { UnprocessableEntityException } from '@nestjs/common';
import {
  findCancelNoticeRecipient,
  queueCancelNoticeInTx,
} from './workshop-order-cancel-notice.js';

const SCOPE = { tenantId: 'tenant-1', siteId: 'site-1', orderId: 'wo-1' };
const DAY_MS = 86_400_000;

function createDb(options: {
  startAt: Date | null;
  originRequestId?: string | null;
  requests?: Array<{ id: string; email: string } | null>;
}) {
  const findRequest = jest.fn().mockResolvedValue(null);
  for (const row of options.requests ?? []) {
    findRequest.mockResolvedValueOnce(row);
  }
  return {
    workshopOrder: {
      findFirst: jest.fn().mockResolvedValue({
        scheduled_start_at: options.startAt,
        online_booking_request_id: options.originRequestId ?? null,
      }),
    },
    workshopBookingRequest: { findFirst: findRequest },
  };
}

const future = () => new Date(Date.now() + DAY_MS);

describe('findCancelNoticeRecipient (AUT-3784)', () => {
  it('returns the address of the request the order was created from, in tenant and site scope', async () => {
    const startAt = future();
    const db = createDb({
      startAt,
      originRequestId: 'req-1',
      requests: [{ id: 'req-1', email: 'kunde@example.com' }],
    });

    await expect(
      findCancelNoticeRecipient(db as never, SCOPE),
    ).resolves.toEqual({
      requestId: 'req-1',
      email: 'kunde@example.com',
      startAt,
    });
    expect(db.workshopBookingRequest.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          site_id: 'site-1',
          status: 'ACCEPTED',
          id: 'req-1',
        }),
      }),
    );
  });

  it('falls back to a request that was added to the order', async () => {
    const db = createDb({
      startAt: future(),
      requests: [{ id: 'req-2', email: 'zweit@example.com' }],
    });

    await expect(
      findCancelNoticeRecipient(db as never, SCOPE),
    ).resolves.toMatchObject({ requestId: 'req-2' });
    expect(db.workshopBookingRequest.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ attached_order_id: 'wo-1' }),
      }),
    );
  });

  it.each([
    ['no appointment', null],
    ['a past appointment', new Date(Date.now() - DAY_MS)],
  ])('offers nothing for %s', async (_label, startAt) => {
    const db = createDb({ startAt, originRequestId: 'req-1' });

    await expect(
      findCancelNoticeRecipient(db as never, SCOPE),
    ).resolves.toBeNull();
    expect(db.workshopBookingRequest.findFirst).not.toHaveBeenCalled();
  });

  it('offers nothing for an order without an online request', async () => {
    const db = createDb({ startAt: future() });

    await expect(
      findCancelNoticeRecipient(db as never, SCOPE),
    ).resolves.toBeNull();
  });
});

describe('queueCancelNoticeInTx (AUT-3784)', () => {
  it('refuses with 422 when the mail is not written', async () => {
    const db = createDb({
      startAt: future(),
      requests: [{ id: 'req-2', email: 'zweit@example.com' }],
    });
    const notifications = {
      enqueueCancelledInTx: jest
        .fn()
        .mockResolvedValue({ status: 'skipped', reason: 'NOT_BUILDABLE' }),
    };

    await expect(
      queueCancelNoticeInTx(db as never, notifications, SCOPE, undefined),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });
});
