import { describe, expect, it, vi } from 'vitest';
import { OnlineBookingDecisionService } from './online-booking-decision.service.js';

const NOW = new Date('2026-12-10T10:00:00Z');

type Decision = 'accept' | 'reject';

function setup(user: object | undefined) {
  const tx = {
    user: { findFirst: vi.fn().mockResolvedValue({ id: 'db-u-7' }) },
    $queryRaw: vi.fn().mockResolvedValue([{ id: 's-1', is_active: true }]),
    workshopOrder: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'o-1',
        order_number: 'WO-1',
        notes: null,
        scheduled_start_at: null,
      }),
      updateMany: vi.fn(),
    },
    workshopAppointmentType: { findFirst: vi.fn().mockResolvedValue(null) },
    workshopBookingRequest: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findFirstOrThrow: vi.fn().mockImplementation(() =>
        Promise.resolve({
          id: 'r-1',
          customer_name: 'Max Muster',
          phone: null,
          bay_id: 'bay-1',
          scheduled_start_at: new Date('2026-12-14T08:00:00Z'),
          scheduled_end_at: new Date('2026-12-14T09:00:00Z'),
          decided_by_user_id: (
            tx.workshopBookingRequest.updateMany.mock.calls[0] as [
              { data: { decided_by_user_id: string | null } },
            ]
          )[0].data.decided_by_user_id,
        }),
      ),
    },
  };
  const audit = { recordTenantMutation: vi.fn() };
  const notifications = {
    enqueueRejectedInTx: vi.fn().mockResolvedValue({}),
    enqueueAcceptedInTx: vi.fn().mockResolvedValue({}),
    wakeUp: vi.fn(),
  };
  const service = new OnlineBookingDecisionService(
    {
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    } as never,
    {
      getTenantId: () => Promise.resolve('t-1'),
      getAuthenticatedUser: () => user,
    } as never,
    { getSiteId: () => Promise.resolve('s-1') } as never,
    {} as never,
    {} as never,
    notifications as never,
    audit as never,
  );
  const run = (decision: Decision) =>
    decision === 'accept'
      ? service.accept(
          'r-1',
          { attachToOrderId: 'o-1', confirmOtherRequester: true },
          NOW,
        )
      : service.reject('r-1', { reason: 'NO_CAPACITY' } as never, NOW);
  return { tx, audit, run };
}

const OUTCOMES = {
  accept: { status: 'ACCEPTED', reason: null },
  reject: { status: 'REJECTED', reason: 'NO_CAPACITY' },
} as const;

describe.each(['accept', 'reject'] as const)(
  'OnlineBookingDecisionService.%s audit (AUT-1892)',
  (decision) => {
    const outcome = OUTCOMES[decision];

    it('stores the deciding user and writes an audit entry', async () => {
      const { tx, audit, run } = setup({ userId: 'u-7', tenantId: 't-1' });

      await run(decision);

      expect(tx.workshopBookingRequest.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: 't-1' }),
          data: expect.objectContaining({
            status: outcome.status,
            decided_by_user_id: 'db-u-7',
          }),
        }),
      );
      expect(audit.recordTenantMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'WorkshopBookingRequest',
          entityId: 'r-1',
          after: expect.objectContaining({
            status: outcome.status,
            reason: outcome.reason,
            decided_by_user_id: 'db-u-7',
          }),
        }),
        tx,
      );
    });

    it('leaves the decider empty for an API-key principal', async () => {
      const { tx, audit, run } = setup({
        userId: 'k-1',
        tenantId: 't-1',
        apiKeyId: 'key-1',
      });

      await run(decision);

      expect(tx.user.findFirst).not.toHaveBeenCalled();
      expect(tx.workshopBookingRequest.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ decided_by_user_id: null }),
        }),
      );
      expect(audit.recordTenantMutation).toHaveBeenCalledWith(
        expect.objectContaining({ actorUserId: null }),
        tx,
      );
    });
  },
);
