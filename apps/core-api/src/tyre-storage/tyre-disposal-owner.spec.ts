import { describe, expect, it, vi } from 'vitest';
import { TyreDisposalService } from './tyre-disposal.service.js';
import { reassignTyreSetOwner } from './tyre-set-owner.js';

// AUT-4168: the consent belongs to the customer who gave it, not to the set.
describe('tyre disposal and a change of owner', () => {
  it('cancels a marked disposal together with the owner change', async () => {
    const cancel = vi.fn(async (_args: unknown) => ({ count: 1 }));
    const tx = {
      tyreSet: { updateMany: async () => ({ count: 1 }) },
      tyreSetDisposal: { updateMany: cancel },
      tyreSetEvent: { create: async () => ({}) },
    };
    const occurredAt = new Date('2026-01-05T10:00:00.000Z');

    await reassignTyreSetOwner(tx as never, {
      tenantId: 'tenant-1',
      siteId: 'site-1',
      tyreSetId: 'set-1',
      fromCustomerId: 'anna',
      toCustomerId: 'bernd',
      userId: 'user-1',
      occurredAt,
    });

    expect(cancel).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', tyre_set_id: 'set-1', state: 'PENDING' },
      data: {
        state: 'CANCELLED',
        closed_at: occurredAt,
        closed_by_user_id: 'user-1',
      },
    });
  });

  it.each([['anna'], [null]])(
    'refuses to complete a consent of %s for a set of another customer',
    async (consentCustomerId) => {
      const dispose = vi.fn();
      const prisma = {
        tyreSet: {
          findFirst: async () => ({
            id: 'set-1',
            status: 'IN_STORAGE',
            customer_id: 'bernd',
          }),
        },
        tyreSetDisposal: {
          findFirst: async () => ({
            id: 'disposal-1',
            consent_customer_id: consentCustomerId,
          }),
        },
      };
      const service = new TyreDisposalService(
        prisma as never,
        {
          getTenantId: async () => 'tenant-1',
          getAuthenticatedUser: () => ({ userId: 'user-1', role: 'SALES' }),
        } as never,
        { getSiteId: async () => 'site-1' } as never,
        {} as never,
        { dispose } as never,
        {} as never,
        {} as never,
        {} as never,
      );

      await expect(service.complete('set-1')).rejects.toMatchObject({
        response: { code: 'TYRE_DISPOSAL_NOT_PENDING' },
      });
      expect(dispose).not.toHaveBeenCalled();
    },
  );
});
