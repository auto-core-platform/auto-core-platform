import { describe, expect, it, vi } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { VehicleDepositsService } from './vehicle-deposits.service.js';

function setup(updated: number, existing: { id: string } | null) {
  const prisma = {
    tenantMember: {
      findFirst: vi.fn(() => Promise.resolve({ user_id: 'u1' })),
    },
    siteMembership: {
      findMany: vi.fn(() => Promise.resolve([{ site_id: 's1' }])),
    },
    vehicleDeposit: {
      updateMany: vi.fn(() => Promise.resolve({ count: updated })),
      findFirst: vi.fn(() => Promise.resolve(existing)),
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

    await service.payBack('d1', 'BANK_TRANSFER');

    expect(prisma.vehicleDeposit.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'd1',
        tenant_id: 't1',
        site_id: { in: ['s1'] },
        status: 'CUSTOMER_CREDIT',
      },
      data: expect.objectContaining({
        status: 'PAID_BACK',
        paid_back_method: 'BANK_TRANSFER',
        resolved_by_user_id: 'u1',
      }),
    });
  });

  it.each([
    ['a deposit in another state', { id: 'd1' }, ConflictException],
    ['an unknown deposit', null, NotFoundException],
  ])('refuses %s', async (_label, existing, error) => {
    const { service } = setup(0, existing);

    await expect(service.payBack('d1', 'CASH')).rejects.toThrow(error);
  });
});

describe('the open deposit list (AUT-4688)', () => {
  const row = (method: string | null, mode: string) => ({
    id: `${method}-${mode}`,
    vehicle_id: 'v1',
    vehicle: { make: 'Volvo', model: 'V60', plate: null },
    customer_id: 'c1',
    customer: { company_name: null, first_name: 'Susi', last_name: 'Sorglos' },
    amount: new Prisma.Decimal(2000),
    method,
    received_on: new Date('2026-01-05T00:00:00.000Z'),
    received_by: null,
    status: 'HELD',
    site: { legal_entity: { rksv_mode: mode } },
  });

  it('marks cash and card at an ACP register site as outside the register', async () => {
    const { service, prisma } = setup(0, null);
    Object.assign(prisma.vehicleDeposit, {
      findMany: vi.fn(() =>
        Promise.resolve([
          row('CASH', 'REQUIRED_ACP_TSE'),
          row('CARD', 'REQUIRED_ACP_RKSV'),
          row('BANK_TRANSFER', 'REQUIRED_ACP_TSE'),
          row(null, 'REQUIRED_ACP_TSE'),
          row('CASH', 'REQUIRED_EXTERNAL_KASSE'),
        ]),
      ),
    });

    const { items } = await service.listOpen();

    expect(items.map((item) => item.outsideRegister)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });
});
