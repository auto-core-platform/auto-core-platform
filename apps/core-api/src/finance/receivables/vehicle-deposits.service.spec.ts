import { jest } from '@jest/globals';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { VehicleDepositsService } from './vehicle-deposits.service.js';

function setup(updated: number, existing: { id: string } | null) {
  const prisma = {
    tenantMember: {
      findFirst: jest.fn(() => Promise.resolve({ user_id: 'u1' })),
    },
    siteMembership: {
      findMany: jest.fn(() => Promise.resolve([{ site_id: 's1' }])),
    },
    vehicleDeposit: {
      updateMany: jest.fn(() => Promise.resolve({ count: updated })),
      findFirst: jest.fn(() => Promise.resolve(existing)),
    },
  };
  const tenant = {
    getTenantId: () => Promise.resolve('t1'),
    getAuthenticatedUser: () => ({ userId: 'fb-1' }),
  };
  return {
    prisma,
    service: new VehicleDepositsService(prisma as never, tenant as never),
  };
}

describe('paying back a kept deposit (AUT-4444)', () => {
  it('moves only a kept credit of the member sites and records who did it', async () => {
    const { service, prisma } = setup(1, null);

    await service.payBack('d1');

    expect(prisma.vehicleDeposit.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'd1',
        tenant_id: 't1',
        site_id: { in: ['s1'] },
        status: 'CUSTOMER_CREDIT',
      },
      data: expect.objectContaining({
        status: 'PAID_BACK',
        resolved_by_user_id: 'u1',
      }),
    });
  });

  it.each([
    ['a deposit in another state', { id: 'd1' }, ConflictException],
    ['an unknown deposit', null, NotFoundException],
  ])('refuses %s', async (_label, existing, error) => {
    const { service } = setup(0, existing);

    await expect(service.payBack('d1')).rejects.toThrow(error);
  });
});
