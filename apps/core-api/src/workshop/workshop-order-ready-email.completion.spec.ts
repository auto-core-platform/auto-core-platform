import { UnprocessableEntityException } from '@nestjs/common';
import { WorkshopOrderReadyEmailService } from './workshop-order-ready-email.service.js';

const INPUT = {
  tenantId: 'tenant-1',
  siteId: 'site-1',
  orderId: 'order-1',
  occurredAt: new Date('2026-01-02T03:04:05.000Z'),
};

function build() {
  const tx = {
    workshopOrder: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ id: 'order-1', purpose: 'CUSTOMER_REPAIR' }),
    },
    user: { findFirst: jest.fn().mockResolvedValue({ id: 'user-1' }) },
  };
  const audit = {
    recordTenantMutation: jest.fn().mockResolvedValue(undefined),
  };
  const tenantContext = {
    getAuthenticatedUser: () => ({ userId: 'fb-1', role: 'OWNER' }),
  };
  const service = new WorkshopOrderReadyEmailService(
    {} as never,
    tenantContext as never,
    {} as never,
    {} as never,
    {} as never,
    audit as never,
    {} as never,
    {} as never,
  );
  const queue = jest.fn();
  Object.assign(service, { queueReadyEmailInTx: queue });
  return { service, tx, audit, queue };
}

describe('WorkshopOrderReadyEmailService.onOrderCompletedInTx (AUT-2624)', () => {
  it('audits who triggered the customer email and when', async () => {
    const { service, tx, audit, queue } = build();
    queue.mockResolvedValue({ status: 'queued', outboxId: 'outbox-1' });

    const outboxId = await service.onOrderCompletedInTx(tx as never, {
      ...INPUT,
      explicit: true,
    });

    expect(outboxId).toBe('outbox-1');
    expect(audit.recordTenantMutation).toHaveBeenCalledTimes(1);
    expect(audit.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'NotificationOutbox',
        entityId: 'outbox-1',
        actorUserId: 'user-1',
        after: expect.objectContaining({
          workshop_order_id: 'order-1',
          triggered_by_user_id: 'user-1',
          triggered_at: '2026-01-02T03:04:05.000Z',
        }),
      }),
      tx,
    );
  });

  it('refuses an explicit choice without a confirmed address with a code and audits nothing', async () => {
    const { service, tx, audit, queue } = build();
    queue.mockResolvedValue({
      status: 'skipped',
      skipReason: 'email_not_buildable',
    });

    const attempt = service.onOrderCompletedInTx(tx as never, {
      ...INPUT,
      explicit: true,
    });

    await expect(attempt).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(attempt).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'READY_EMAIL_BLOCKED' }),
    });
    expect(audit.recordTenantMutation).not.toHaveBeenCalled();
  });
});
