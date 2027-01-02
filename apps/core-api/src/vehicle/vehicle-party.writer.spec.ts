import { describe, expect, it, vi } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, VehicleRecordSource } from '@prisma/client';
import {
  addPartyInTx,
  setOwnerInTx,
  endPartyInTx,
} from './vehicle-party.writer.js';

const MANUAL = VehicleRecordSource.MANUAL;
const ctx = { tenantId: 'tenant-1', today: '2026-11-01' };
const day = (value: string | null) =>
  value === null ? null : new Date(`${value}T00:00:00.000Z`);

const row = (overrides: Record<string, unknown> = {}) => ({
  id: 'p-1',
  tenant_id: 'tenant-1',
  vehicle_id: 'veh-1',
  customer_id: 'cust-a',
  role: 'OWNER',
  valid_from: day('2024-01-01'),
  valid_to: null,
  source: VehicleRecordSource.MANUAL,
  notes: null,
  createdAt: new Date('2024-01-01T00:00:00.000Z'),
  updatedAt: new Date('2024-01-01T00:00:00.000Z'),
  ...overrides,
});

function buildTx(rows: ReturnType<typeof row>[]) {
  return {
    vehicle: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findFirst: vi.fn().mockResolvedValue({ customer_id: null }),
    },
    customer: { findFirst: vi.fn().mockResolvedValue({ id: 'cust-b' }) },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
    customFieldDefinition: { findMany: vi.fn().mockResolvedValue([]) },
    vehicleParty: {
      findMany: vi.fn().mockResolvedValue(rows),
      findFirst: vi.fn().mockResolvedValue(rows[0] ?? null),
      create: vi
        .fn()
        .mockImplementation(({ data }) => ({ id: 'new', ...data })),
      update: vi.fn().mockResolvedValue({}),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
}

describe('setOwnerInTx', () => {
  it('keeps the legacy main contact as an ended OWNER when no OWNER row exists', async () => {
    const tx = buildTx([]);
    tx.vehicle.findFirst.mockResolvedValue({ customer_id: 'cust-a' });

    await setOwnerInTx(tx as never, ctx, 'veh-1', 'cust-b', MANUAL);

    expect(tx.vehicleParty.create).toHaveBeenNthCalledWith(1, {
      data: expect.objectContaining({
        customer_id: 'cust-a',
        role: 'OWNER',
        valid_from: null,
        valid_to: day('2026-11-01'),
        source: 'LEGACY_IMPORT',
      }),
    });
    expect(tx.vehicleParty.create).toHaveBeenNthCalledWith(2, {
      data: expect.objectContaining({
        customer_id: 'cust-b',
        valid_from: day('2026-11-01'),
        valid_to: null,
      }),
    });
  });

  it.each([
    ['PREVIOUS_OWNER', 'PREVIOUS_OWNER'],
    ['an ended OWNER', 'OWNER'],
  ])(
    'starts the archived legacy contact where prior %s history ends',
    async (_label, role) => {
      const tx = buildTx([]);
      const history = row({
        id: 'p-old',
        customer_id: 'cust-old',
        role,
        valid_from: day('2015-01-01'),
        valid_to: day('2019-01-01'),
      });
      tx.vehicleParty.findMany
        .mockResolvedValueOnce([history])
        .mockResolvedValueOnce([history]);
      tx.vehicle.findFirst.mockResolvedValue({ customer_id: 'cust-a' });

      await setOwnerInTx(tx as never, ctx, 'veh-1', 'cust-b', MANUAL);

      expect(tx.vehicleParty.create).toHaveBeenNthCalledWith(1, {
        data: expect.objectContaining({
          customer_id: 'cust-a',
          role: 'OWNER',
          valid_from: day('2019-01-01'),
          valid_to: day('2026-11-01'),
          source: 'LEGACY_IMPORT',
        }),
      });
      expect(tx.vehicleParty.create).toHaveBeenCalledTimes(2);
    },
  );

  it.each(['OWNER', 'PREVIOUS_OWNER'])(
    'does not invent a second period when the ended %s row belongs to the same customer',
    async (role) => {
      const tx = buildTx([]);
      const history = row({
        role,
        customer_id: 'cust-a',
        valid_to: day('2026-10-01'),
      });
      tx.vehicleParty.findMany.mockResolvedValue([history]);
      tx.vehicle.findFirst.mockResolvedValue({ customer_id: 'cust-a' });

      await setOwnerInTx(tx as never, ctx, 'veh-1', 'cust-b', MANUAL);

      expect(tx.vehicleParty.create).toHaveBeenCalledTimes(1);
      expect(tx.vehicleParty.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ customer_id: 'cust-b' }),
      });
    },
  );

  it('skips the legacy contact when prior history already ends today', async () => {
    const tx = buildTx([]);
    const history = row({
      role: 'OWNER',
      customer_id: 'cust-old',
      valid_to: day('2026-11-01'),
    });
    tx.vehicleParty.findMany.mockResolvedValue([history]);
    tx.vehicle.findFirst.mockResolvedValue({ customer_id: 'cust-a' });

    await setOwnerInTx(tx as never, ctx, 'veh-1', 'cust-b', MANUAL);

    expect(tx.vehicleParty.create).toHaveBeenCalledTimes(1);
  });

  it('does not archive a legacy contact when there is none', async () => {
    const tx = buildTx([]);

    await setOwnerInTx(tx as never, ctx, 'veh-1', 'cust-b', MANUAL);

    expect(tx.vehicleParty.create).toHaveBeenCalledTimes(1);
  });

  it('ends the active OWNER today and starts the new OWNER today', async () => {
    const tx = buildTx([row()]);
    // The second timeline read sees the ended owner, as it does in the database.
    tx.vehicleParty.findMany
      .mockResolvedValueOnce([row()])
      .mockResolvedValueOnce([row({ valid_to: day('2026-11-01') })]);

    await setOwnerInTx(tx as never, ctx, 'veh-1', 'cust-b', MANUAL);

    expect(tx.vehicleParty.update).toHaveBeenCalledWith({
      where: { tenant_id_id: { tenant_id: 'tenant-1', id: 'p-1' } },
      data: { valid_to: day('2026-11-01') },
    });
    expect(tx.vehicleParty.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        customer_id: 'cust-b',
        role: 'OWNER',
        valid_from: day('2026-11-01'),
        valid_to: null,
        source: 'MANUAL',
      }),
    });
    expect(tx.vehicle.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'veh-1', tenant_id: 'tenant-1' },
      data: { customer_id: 'cust-b' },
    });
  });

  it('hands over on the given past day: old owner ends and new owner starts there', async () => {
    const tx = buildTx([row()]);
    tx.vehicleParty.findMany
      .mockResolvedValueOnce([row()])
      .mockResolvedValueOnce([row({ valid_to: day('2026-10-15') })]);

    await setOwnerInTx(
      tx as never,
      ctx,
      'veh-1',
      'cust-b',
      MANUAL,
      '2026-10-15',
    );

    expect(tx.vehicleParty.update).toHaveBeenCalledWith({
      where: { tenant_id_id: { tenant_id: 'tenant-1', id: 'p-1' } },
      data: { valid_to: day('2026-10-15') },
    });
    expect(tx.vehicleParty.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        customer_id: 'cust-b',
        valid_from: day('2026-10-15'),
        valid_to: null,
      }),
    });
  });

  it('rejects a hand-over day in the future before any write', async () => {
    const tx = buildTx([row()]);

    await expect(
      setOwnerInTx(tx as never, ctx, 'veh-1', 'cust-b', MANUAL, '2026-11-02'),
    ).rejects.toMatchObject({
      response: { code: 'VEHICLE_PARTY_FUTURE_START_UNSUPPORTED' },
    });
    expect(tx.vehicleParty.update).not.toHaveBeenCalled();
    expect(tx.vehicleParty.create).not.toHaveBeenCalled();
  });

  it.each(['2024-01-01', '2023-12-31'])(
    'rejects a hand-over day %s that is not after the current owner started',
    async (requested) => {
      const tx = buildTx([row()]);

      await expect(
        setOwnerInTx(tx as never, ctx, 'veh-1', 'cust-b', MANUAL, requested),
      ).rejects.toMatchObject({
        response: { code: 'VEHICLE_PARTY_INTERVAL_INVALID' },
      });
      expect(tx.vehicleParty.update).not.toHaveBeenCalled();
      expect(tx.vehicleParty.create).not.toHaveBeenCalled();
    },
  );

  it('re-points a manual OWNER that started today instead of creating a future OWNER', async () => {
    const tx = buildTx([row({ valid_from: day('2026-11-01') })]);

    await setOwnerInTx(tx as never, ctx, 'veh-1', 'cust-b', MANUAL);

    expect(tx.vehicleParty.create).not.toHaveBeenCalled();
    expect(tx.vehicleParty.update).toHaveBeenCalledWith({
      where: { tenant_id_id: { tenant_id: 'tenant-1', id: 'p-1' } },
      data: { customer_id: 'cust-b', notes: null },
    });
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenant_id: 'tenant-1',
        entity_type: 'VehicleParty',
        entity_id: 'p-1',
        action: 'UPDATE',
        changed_fields: ['customer_id'],
        before: expect.objectContaining({ customer_id: 'cust-a' }),
        after: expect.objectContaining({ customer_id: 'cust-b' }),
      }),
    });
  });

  it('withdraws a manual OWNER that started today when the contact is cleared', async () => {
    const tx = buildTx([row({ valid_from: day('2026-11-01') })]);

    await setOwnerInTx(tx as never, ctx, 'veh-1', null, MANUAL);

    expect(tx.vehicleParty.deleteMany).toHaveBeenCalledWith({
      where: { id: 'p-1', tenant_id: 'tenant-1' },
    });
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        entity_id: 'p-1',
        action: 'DELETE',
        before: expect.objectContaining({ customer_id: 'cust-a' }),
      }),
    });
    expect(tx.vehicle.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'veh-1', tenant_id: 'tenant-1' },
      data: { customer_id: null },
    });
  });

  it('refuses to rewrite an imported OWNER that started today', async () => {
    const tx = buildTx([
      row({
        valid_from: day('2026-11-01'),
        source: VehicleRecordSource.LEGACY_IMPORT,
      }),
    ]);

    await expect(
      setOwnerInTx(tx as never, ctx, 'veh-1', 'cust-b', MANUAL),
    ).rejects.toThrow(ConflictException);
    expect(tx.vehicleParty.update).not.toHaveBeenCalled();
    expect(tx.vehicleParty.deleteMany).not.toHaveBeenCalled();
  });

  it('writes no party when the active OWNER already is the customer', async () => {
    const tx = buildTx([row()]);

    await setOwnerInTx(tx as never, ctx, 'veh-1', 'cust-a', MANUAL);

    expect(tx.vehicleParty.update).not.toHaveBeenCalled();
    expect(tx.vehicleParty.create).not.toHaveBeenCalled();
    expect(tx.vehicle.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'veh-1', tenant_id: 'tenant-1' },
      data: { customer_id: 'cust-a' },
    });
  });

  it('starts the first OWNER with the given source when the vehicle has none', async () => {
    const tx = buildTx([]);

    await setOwnerInTx(
      tx as never,
      ctx,
      'veh-1',
      'cust-b',
      VehicleRecordSource.LEGACY_IMPORT,
    );

    expect(tx.vehicleParty.update).not.toHaveBeenCalled();
    expect(tx.vehicleParty.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        customer_id: 'cust-b',
        role: 'OWNER',
        source: 'LEGACY_IMPORT',
      }),
    });
    expect(tx.vehicle.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'veh-1', tenant_id: 'tenant-1' },
      data: { customer_id: 'cust-b' },
    });
  });

  it('ends the OWNER, payer and leasing for null and starts none', async () => {
    const tx = buildTx([
      row(),
      row({ id: 'p-2', role: 'BILL_TO', customer_id: 'cust-c' }),
      row({ id: 'p-3', role: 'LEASING', customer_id: 'cust-d' }),
    ]);

    await setOwnerInTx(tx as never, ctx, 'veh-1', null, MANUAL);

    expect(tx.vehicleParty.create).not.toHaveBeenCalled();
    expect(tx.vehicleParty.update).toHaveBeenCalledTimes(3);
    for (const id of ['p-1', 'p-2', 'p-3']) {
      expect(tx.vehicleParty.update).toHaveBeenCalledWith({
        where: { tenant_id_id: { tenant_id: 'tenant-1', id } },
        data: { valid_to: day('2026-11-01') },
      });
    }
    expect(tx.vehicle.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'veh-1', tenant_id: 'tenant-1' },
      data: { customer_id: null },
    });
  });

  it('locks the vehicle row before it reads the timeline, inside the given transaction', async () => {
    const tx = buildTx([row()]);
    tx.vehicleParty.findMany
      .mockResolvedValueOnce([row()])
      .mockResolvedValueOnce([row({ valid_to: day('2026-11-01') })]);

    await setOwnerInTx(tx as never, ctx, 'veh-1', 'cust-b', MANUAL);

    expect(tx.vehicle.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      tx.vehicleParty.findMany.mock.invocationCallOrder[0],
    );
    expect(tx.vehicle.updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: 'veh-1', tenant_id: 'tenant-1' },
      data: { updatedAt: expect.any(Date) },
    });
  });

  it('rejects a customer of another tenant before it writes anything but the lock', async () => {
    const tx = buildTx([row()]);
    tx.customer.findFirst.mockResolvedValue(null);

    await expect(
      setOwnerInTx(tx as never, ctx, 'veh-1', 'cust-other', MANUAL),
    ).rejects.toThrow(NotFoundException);
    expect(tx.customer.findFirst).toHaveBeenCalledWith({
      where: { id: 'cust-other', tenant_id: 'tenant-1' },
      select: { id: true },
    });
    expect(tx.vehicleParty.update).not.toHaveBeenCalled();
    expect(tx.vehicleParty.create).not.toHaveBeenCalled();
    expect(tx.vehicle.updateMany).toHaveBeenCalledTimes(1);
  });
});

describe('addPartyInTx', () => {
  it('maps a unique-index violation to the same 409 as the service check', async () => {
    const tx = buildTx([]);
    tx.vehicleParty.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('unique', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );

    await expect(
      addPartyInTx(tx as never, ctx, 'veh-1', {
        customer_id: 'cust-b',
        role: 'OWNER',
        valid_from: '2026-01-01',
        valid_to: null,
        notes: null,
        source: VehicleRecordSource.MANUAL,
      }),
    ).rejects.toThrow(ConflictException);
  });
});

describe('endPartyInTx', () => {
  it('only ends an open-ended party', async () => {
    const tx = buildTx([row({ valid_to: day('2026-06-01') })]);

    const error = await endPartyInTx(
      tx as never,
      ctx,
      'veh-1',
      'p-1',
      '2026-11-01',
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConflictException);
    expect(error).toMatchObject({
      response: { code: 'VEHICLE_PARTY_ALREADY_ENDED' },
    });
    expect(tx.vehicleParty.update).not.toHaveBeenCalled();
  });

  it('ends the party without touching the main contact', async () => {
    const tx = buildTx([row()]);

    await endPartyInTx(tx as never, ctx, 'veh-1', 'p-1', '2026-11-01');

    expect(tx.vehicleParty.update).toHaveBeenCalledWith({
      where: { tenant_id_id: { tenant_id: 'tenant-1', id: 'p-1' } },
      data: { valid_to: day('2026-11-01') },
    });
    expect(tx.vehicle.updateMany).toHaveBeenCalledTimes(1); // the lock only
  });
});
