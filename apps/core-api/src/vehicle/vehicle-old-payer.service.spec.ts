import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { VehicleOldPayerService } from './vehicle-old-payer.service.js';

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const customer = (id: string) => ({ id, first_name: id, last_name: 'Test' });

function partyRow(
  id: string,
  payerFrom: string | null,
  ownerFrom: string | null,
) {
  return {
    id,
    vehicle_id: `veh-${id}`,
    role: 'BILL_TO',
    valid_from: payerFrom ? day(payerFrom) : null,
    customer: customer('payer'),
    vehicle: {
      id: `veh-${id}`,
      plate: 'W-1',
      make: 'VW',
      model: 'Golf',
      parties: [
        {
          valid_from: ownerFrom ? day(ownerFrom) : null,
          customer: customer('owner'),
        },
      ],
    },
  };
}

function setup(rows: ReturnType<typeof partyRow>[], role = 'OWNER') {
  const db = {
    vehicleParty: {
      findMany: jest.fn(async () => rows),
      update: jest
        .fn<(args: object) => Promise<object>>()
        .mockResolvedValue({}),
    },
    vehicle: { updateMany: jest.fn(async () => ({ count: 1 })) },
  };
  const prisma = {
    ...db,
    $transaction: (run: (tx: typeof db) => unknown) => run(db),
  };
  const service = new VehicleOldPayerService(
    prisma as never,
    {
      getTenantId: async () => 'tenant-1',
      getAuthenticatedUser: () => ({ role }),
    } as never,
  );
  return { service, db };
}

describe('VehicleOldPayerService (AUT-4697)', () => {
  const rows = [
    partyRow('before', '2024-01-01', '2025-06-01'),
    partyRow('unbounded', null, '2025-06-01'),
    partyRow('same-day', '2025-06-01', '2025-06-01'),
    partyRow('owner-unknown', '2024-01-01', null),
  ];

  it('lists only payers that started before the present owner', async () => {
    const { service } = setup(rows);

    const { data } = await service.list();

    expect(data.map((entry) => entry.party_id)).toEqual([
      'before',
      'unbounded',
    ]);
    expect(data[0]).toMatchObject({
      payer_since: '2024-01-01',
      owner_since: '2025-06-01',
    });
  });

  it('lists nothing when no payer is older than its owner', async () => {
    const { service } = setup([]);

    await expect(service.list()).resolves.toEqual({ data: [] });
  });

  it('ends the chosen ones on the day the owner started and ignores other ids', async () => {
    const { service, db } = setup(rows);

    await expect(service.end(['before', 'same-day'])).resolves.toEqual({
      ended: 1,
    });

    expect(db.vehicleParty.update).toHaveBeenCalledTimes(1);
    expect(db.vehicleParty.update).toHaveBeenCalledWith({
      where: { tenant_id_id: { tenant_id: 'tenant-1', id: 'before' } },
      data: { valid_to: day('2025-06-01') },
    });
  });

  it('refuses a role that may not change parties', async () => {
    const { service, db } = setup(rows, 'TECH');

    await expect(service.end(['before'])).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(db.vehicleParty.update).not.toHaveBeenCalled();
  });
});
