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

describe('requireCheckInChecklistAnswered', () => {
  const txWith = (open: number) => {
    const count = jest.fn().mockResolvedValue(open);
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
    const orderUpdate = jest.fn().mockResolvedValue({ count: 1 });
    const vehicleUpdate = jest.fn().mockResolvedValue({ count: 1 });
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
      data: { odometer: 125000, fuel_level: 75 },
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
