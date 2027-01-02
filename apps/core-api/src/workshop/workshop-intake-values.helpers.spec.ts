import { describe, expect, it, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { WorkshopOrderStatus } from '@prisma/client';
import {
  changedIntakeValues,
  executeIntakeValuesUpdate,
  hasIntakeValueFields,
  intakeValuesData,
} from './workshop-intake-values.helpers.js';

const current = {
  id: 'wo-1',
  status: WorkshopOrderStatus.INTAKE,
  vehicle_id: 'v-1',
  callback_phone: null,
  approval_limit_cents: 20000,
  odometer: 50000,
  fuel_level: 40,
  key_tag: null,
};

function build() {
  const checkIn = vi.fn().mockResolvedValue({ count: 1 });
  const tx = {
    workshopCheckIn: { updateMany: checkIn },
    workshopRepairOrder: { deleteMany: vi.fn() },
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'wo-1' }]),
    workshopOrder: {
      findFirstOrThrow: vi.fn().mockResolvedValue(current),
      findFirst: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    vehicleMileageEntry: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
    vehicle: {
      findFirst: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const audit = { recordTenantMutation: vi.fn() };
  const services = {
    prisma: { $transaction: (run: (client: unknown) => unknown) => run(tx) },
    auditService: audit,
  } as any;
  const run = (dto: Parameters<typeof intakeValuesData>[0]) =>
    executeIntakeValuesUpdate({
      services,
      tenantId: 't-1',
      siteId: 's-1',
      id: 'wo-1',
      dto,
      otherData: {},
      movesOrder: false,
    });
  return { tx, audit, run, checkIn };
}

describe('workshop intake values (AUT-3909)', () => {
  it('recognises the five values and clears a blank phone number', () => {
    expect(hasIntakeValueFields({ notes: 'x' })).toBe(false);
    expect(hasIntakeValueFields({ approvalLimitCents: null })).toBe(true);
    expect(intakeValuesData({ callbackPhone: '  ' })).toEqual({
      callback_phone: null,
    });
  });

  it('records only the values that really change', () => {
    expect(
      changedIntakeValues(current, { fuel_level: 40, odometer: 50100 }),
    ).toEqual({
      columns: ['odometer'],
      before: { odometer: 50000 },
      after: { odometer: 50100 },
    });
  });

  it('writes the history inside the transaction with old and new value', async () => {
    const { tx, audit, run } = build();

    await run({ approvalLimitCents: null });

    expect(audit.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entityId: 'wo-1',
        before: { approval_limit_cents: 20000 },
        after: { approval_limit_cents: null },
      }),
      tx,
    );
    expect(tx.vehicle.updateMany).not.toHaveBeenCalled();
  });

  it('drops the printed repair orders only when the payer changes too (AUT-4909)', async () => {
    const { tx, run } = build();

    await run({ fuelLevel: 40 });
    expect(tx.workshopRepairOrder.deleteMany).not.toHaveBeenCalled();

    await run({ fuelLevel: 40, billToCustomerId: null });
    expect(tx.workshopRepairOrder.deleteMany).toHaveBeenCalledWith({
      where: { tenant_id: 't-1', workshop_order_id: 'wo-1', status: 'PRINTED' },
    });
  });

  it('writes no history when nothing changes', async () => {
    const { audit, run } = build();

    await run({ fuelLevel: 40 });

    expect(audit.recordTenantMutation).not.toHaveBeenCalled();
  });

  it('refuses a lower odometer until it is confirmed', async () => {
    const { tx, run } = build();

    await expect(run({ odometer: 49000 })).rejects.toThrow(ConflictException);
    expect(tx.workshopOrder.updateMany).not.toHaveBeenCalled();

    await run({ odometer: 49000, confirmLowerOdometer: true });
    expect(tx.vehicle.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { mileage: 49000 } }),
    );
  });

  it('saves a trimmed key tag with history and hands it to the unsigned check-in (AUT-4041)', async () => {
    const { tx, audit, run, checkIn } = build();

    await run({ keyTag: ' Haken 12 ' });

    expect(tx.workshopOrder.updateMany).toHaveBeenCalledWith({
      where: { id: 'wo-1', tenant_id: 't-1', site_id: 's-1' },
      data: { key_tag: 'Haken 12' },
    });
    expect(audit.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        before: { key_tag: null },
        after: { key_tag: 'Haken 12' },
      }),
      tx,
    );
    expect(checkIn).toHaveBeenCalledWith({
      where: { tenant_id: 't-1', workshop_order_id: 'wo-1', status: 'DRAFT' },
      data: { key_tag: 'Haken 12', revision: { increment: 1 } },
    });
  });

  it('clears a blank key tag (AUT-4041)', () => {
    expect(intakeValuesData({ keyTag: '  ' })).toEqual({ key_tag: null });
  });

  it('carries a corrected reading into the unsigned check-in draft only', async () => {
    const { checkIn, run } = build();

    await run({ callbackPhone: '+43 1' });
    expect(checkIn).not.toHaveBeenCalled();

    await run({ fuelLevel: 60 });
    expect(checkIn).toHaveBeenCalledWith({
      where: { tenant_id: 't-1', workshop_order_id: 'wo-1', status: 'DRAFT' },
      data: { fuel_level: 60, revision: { increment: 1 } },
    });
  });

  it('refuses the request with 409 when a sent known value is outdated (AUT-4018)', async () => {
    const { tx, audit, run } = build();
    tx.workshopOrder.updateMany.mockResolvedValue({ count: 0 });
    tx.workshopOrder.findFirst
      .mockResolvedValueOnce({ id: 'wo-1' })
      .mockResolvedValueOnce(null);

    await expect(
      run({ fuelLevel: 60, notes: 'b', expectedNotes: 'a' }),
    ).rejects.toMatchObject({
      response: { code: 'WORKSHOP_ORDER_FIELD_STALE' },
    });
    expect(audit.recordTenantMutation).not.toHaveBeenCalled();
  });
});
