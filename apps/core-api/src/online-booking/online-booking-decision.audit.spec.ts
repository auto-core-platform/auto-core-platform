import { OnlineBookingDecisionService } from './online-booking-decision.service.js';

const NOW = new Date('2026-12-10T10:00:00Z');

function setup(user: object | undefined) {
  const tx = {
    user: { findFirst: jest.fn().mockResolvedValue({ id: 'db-u-7' }) },
    $queryRaw: jest.fn().mockResolvedValue([{ id: 's-1', is_active: true }]),
    workshopBookingRequest: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirstOrThrow: jest.fn().mockImplementation(() =>
        Promise.resolve({
          id: 'r-1',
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
  const audit = { recordTenantMutation: jest.fn() };
  const notifications = {
    enqueueRejectedInTx: jest.fn().mockResolvedValue({}),
    wakeUp: jest.fn(),
  };
  const service = new OnlineBookingDecisionService(
    {
      $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    } as never,
    {
      getTenantId: () => Promise.resolve('t-1'),
      getAuthenticatedUser: () => user,
    } as never,
    { getSiteId: () => Promise.resolve('s-1') } as never,
    {} as never,
    {} as never,
    notifications as never,
    { emitEntityUpdated: jest.fn() } as never,
    audit as never,
  );
  return { service, tx, audit };
}

describe('OnlineBookingDecisionService.reject audit (AUT-1892)', () => {
  it('stores the deciding user and writes an audit entry for the rejection', async () => {
    const { service, tx, audit } = setup({ userId: 'u-7', tenantId: 't-1' });

    await service.reject('r-1', { reason: 'NO_CAPACITY' } as never, NOW);

    expect(tx.workshopBookingRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 't-1' }),
        data: expect.objectContaining({
          status: 'REJECTED',
          decided_by_user_id: 'db-u-7',
        }),
      }),
    );
    expect(audit.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'WorkshopBookingRequest',
        entityId: 'r-1',
        actorUserId: 'u-7',
        after: expect.objectContaining({
          status: 'REJECTED',
          reason: 'NO_CAPACITY',
          decided_by_user_id: 'db-u-7',
        }),
      }),
      tx,
    );
  });

  it('leaves the decider empty for an API-key principal', async () => {
    const { service, tx, audit } = setup({
      userId: 'k-1',
      tenantId: 't-1',
      apiKeyId: 'key-1',
    });

    await service.reject('r-1', { reason: 'NO_CAPACITY' } as never, NOW);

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
});
