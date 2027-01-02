import { describe, expect, it, vi } from 'vitest';
import { UnprocessableEntityException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  applySignedVehicleValues,
  requireCheckInChecklistAnswered,
  requireCheckInVehicleValues,
  type FrozenCheckInRow,
} from './workshop-check-in-complete-write.js';

const row = (odometer: number | null, fuel_level: number | null) =>
  ({ odometer, fuel_level }) as FrozenCheckInRow;

describe('requireCheckInVehicleValues', () => {
  it('returns the recorded km and fuel, including a real 0', () => {
    expect(requireCheckInVehicleValues(row(0, 0))).toEqual({
      odometer: 0,
      fuel_level: 0,
    });
  });

  it.each([
    [null, 50],
    [87000, null],
    [null, null],
  ])('refuses a draft without both values (%s, %s)', (odometer, fuel) => {
    expect(() => requireCheckInVehicleValues(row(odometer, fuel))).toThrow(
      UnprocessableEntityException,
    );
  });
});

describe('AUT-3912: not readable km and fuel', () => {
  const unreadable = {
    odometer: null,
    fuel_level: null,
    odometer_unreadable: true,
    fuel_level_unreadable: true,
  } as never;

  it('completes without numbers when both are ticked', () => {
    expect(requireCheckInVehicleValues(unreadable)).toEqual({
      odometer: null,
      fuel_level: null,
    });
  });

  it('writes the flags to the order and leaves the vehicle mileage alone', async () => {
    const tx = {
      workshopOrder: { updateMany: vi.fn() },
      vehicle: { updateMany: vi.fn() },
    };
    await applySignedVehicleValues(tx as never, {
      tenantId: 't-1',
      siteId: 's-1',
      orderId: 'o-1',
      vehicleId: 'v-1',
      signed: unreadable,
    });
    expect(tx.workshopOrder.updateMany).toHaveBeenCalledWith({
      where: { id: 'o-1', tenant_id: 't-1', site_id: 's-1' },
      data: {
        odometer: null,
        fuel_level: null,
        odometer_unreadable: true,
        fuel_level_unreadable: true,
      },
    });
    expect(tx.vehicle.updateMany).not.toHaveBeenCalled();
  });
});

describe('requireCheckInChecklistAnswered', () => {
  const txWith = (open: number) => {
    const count = vi.fn().mockResolvedValue(open);
    return {
      count,
      tx: {
        workshopInspectionItem: { count },
      } as unknown as Prisma.TransactionClient,
    };
  };
  const existing = { inspection_id: 'insp-1' } as FrozenCheckInRow;

  it('refuses while a required item has no verdict', async () => {
    const { tx, count } = txWith(2);
    await expect(
      requireCheckInChecklistAnswered(tx, { tenantId: 't1', existing }),
    ).rejects.toMatchObject({
      response: { code: 'CHECK_IN_CHECKLIST_INCOMPLETE' },
    });
    expect(count).toHaveBeenCalledWith({
      where: {
        tenant_id: 't1',
        workshop_inspection_id: 'insp-1',
        passed: null,
        inspection_template_item: { is_required: true },
      },
    });
  });

  it('passes when every required item has a verdict (OK or Mangel)', async () => {
    const { tx } = txWith(0);
    await expect(
      requireCheckInChecklistAnswered(tx, { tenantId: 't1', existing }),
    ).resolves.toBeUndefined();
  });

  it('skips the check for a check-in without a checklist', async () => {
    const { tx, count } = txWith(5);
    await requireCheckInChecklistAnswered(tx, {
      tenantId: 't1',
      existing: { inspection_id: null } as FrozenCheckInRow,
    });
    expect(count).not.toHaveBeenCalled();
  });
});

describe('applySignedVehicleValues', () => {
  it('writes the signed values to the order and only raises the vehicle mileage, tenant-scoped', async () => {
    const orderUpdate = vi.fn().mockResolvedValue({ count: 1 });
    const vehicleUpdate = vi.fn().mockResolvedValue({ count: 1 });
    const tx = {
      workshopOrder: { updateMany: orderUpdate },
      vehicle: { updateMany: vehicleUpdate },
    } as unknown as Prisma.TransactionClient;

    await applySignedVehicleValues(tx, {
      tenantId: 't1',
      siteId: 's1',
      orderId: 'o1',
      vehicleId: 'v1',
      signed: row(125000, 75),
    });

    expect(orderUpdate).toHaveBeenCalledWith({
      where: { id: 'o1', tenant_id: 't1', site_id: 's1' },
      data: {
        odometer: 125000,
        fuel_level: 75,
        odometer_unreadable: false,
        fuel_level_unreadable: false,
      },
    });
    expect(vehicleUpdate).toHaveBeenCalledWith({
      where: {
        id: 'v1',
        tenant_id: 't1',
        OR: [{ mileage: null }, { mileage: { lt: 125000 } }],
      },
      data: { mileage: 125000 },
    });
  });
});
