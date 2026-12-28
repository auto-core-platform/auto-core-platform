import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { FollowUpCallReasonService } from './follow-up-call-reason.service.js';
import { CALL_REASONS } from './follow-up.dto.js';

const SALE_ID = '00000000-0000-4000-8000-000000000002';

function build(sale: { id: string; customer_id: string } | null) {
  const findFirst = jest
    .fn<(args: unknown) => Promise<typeof sale>>()
    .mockResolvedValue(sale);
  const recordTenantMutation = jest
    .fn<(params: unknown) => Promise<void>>()
    .mockResolvedValue(undefined);
  const service = new FollowUpCallReasonService(
    { vehicleSale: { findFirst } } as never,
    {
      getTenantId: async () => 'tenant-1',
      getAuthenticatedUser: () => ({ userId: 'uid-1' }),
    } as never,
    { listAuthorizedSiteIds: async () => ['site-1'] } as never,
    { recordTenantMutation } as never,
  );
  return { service, findFirst, recordTenantMutation };
}

describe('FollowUpCallReasonService (AUT-3688)', () => {
  it.each(CALL_REASONS)(
    'stores %s with customer, member and time, scoped to the tenant',
    async (reason) => {
      const { service, findFirst, recordTenantMutation } = build({
        id: SALE_ID,
        customer_id: 'customer-1',
      });

      const result = await service.record({ sale_id: SALE_ID, reason });

      expect(findFirst).toHaveBeenCalledWith({
        where: {
          id: SALE_ID,
          tenant_id: 'tenant-1',
          site_id: { in: ['site-1'] },
        },
        select: { id: true, customer_id: true },
      });
      expect(recordTenantMutation).toHaveBeenCalledWith({
        entityType: 'VehicleSale',
        entityId: SALE_ID,
        action: 'UPDATE',
        actorUserId: 'uid-1',
        source: 'gewaehrleistung.call-reason',
        after: {
          call_reason: reason,
          customer_id: 'customer-1',
          called_without_consent_at: result.recorded_at,
        },
      });
    },
  );

  it('answers not found with a code and stores nothing for a foreign sale', async () => {
    const { service, recordTenantMutation } = build(null);

    const attempt = service.record({
      sale_id: SALE_ID,
      reason: 'SAFETY_RECALL',
    });

    await expect(attempt).rejects.toThrow(NotFoundException);
    await expect(attempt).rejects.toMatchObject({
      response: { code: 'VEHICLE_SALE_NOT_FOUND' },
    });
    expect(recordTenantMutation).not.toHaveBeenCalled();
  });
});
