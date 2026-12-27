import { describe, expect, it, jest } from '@jest/globals';
import type { Prisma } from '@prisma/client';
import {
  PICKERL_MONTH_PATTERN,
  purchasePickerlInspectedOn,
  recordPurchasePickerl,
  removePurchasePickerl,
} from './vehicle-purchase.pickerl.js';

const RECEIVED = new Date('2026-05-10T12:00:00.000Z');

function txWith(latest: { year: number; month: number } | null) {
  const findFirst = jest
    .fn<(args: unknown) => Promise<unknown>>()
    .mockResolvedValue(
      latest && {
        plaketten_valid_until_year: latest.year,
        plaketten_valid_until_month: latest.month,
      },
    );
  const create = jest.fn<(args: unknown) => Promise<unknown>>();
  return {
    tx: {
      vehicleInspectionRecord: { findFirst, create },
    } as unknown as Prisma.TransactionClient,
    findFirst,
    create,
  };
}

const params = {
  tenantId: 'tenant-1',
  vehicleId: 'vehicle-1',
  stickerMonth: '2027-05',
  purchaseId: 'purchase-1',
  purchaseNumber: 'VP-0001',
  receivedAt: RECEIVED,
};

describe('recordPurchasePickerl', () => {
  it('writes a record dated the day before the receipt, scoped to the tenant', async () => {
    const { tx, findFirst, create } = txWith(null);

    await recordPurchasePickerl({ tx, ...params });

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1', vehicle_id: 'vehicle-1' },
      }),
    );
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenant_id: 'tenant-1',
        vehicle_id: 'vehicle-1',
        inspected_on: new Date('2026-05-09T00:00:00.000Z'),
        plaketten_valid_until_year: 2027,
        plaketten_valid_until_month: 5,
        notes: 'VP-0001',
        vehicle_purchase_id: 'purchase-1',
      }),
    });
  });

  it('adds nothing when the latest record already shows the month', async () => {
    const { tx, create } = txWith({ year: 2027, month: 5 });

    await recordPurchasePickerl({ tx, ...params });

    expect(create).not.toHaveBeenCalled();
  });

  it('adds a record when the latest record shows another month', async () => {
    const { tx, create } = txWith({ year: 2026, month: 5 });

    await recordPurchasePickerl({ tx, ...params });

    expect(create).toHaveBeenCalledTimes(1);
  });

  it('dates an expired sticker no later than the end of its month', () => {
    expect(purchasePickerlInspectedOn('2025-02', RECEIVED)).toEqual(
      new Date('2025-02-28T00:00:00.000Z'),
    );
  });

  it('accepts only YYYY-MM months', () => {
    expect(PICKERL_MONTH_PATTERN.test('2027-05')).toBe(true);
    expect(PICKERL_MONTH_PATTERN.test('2027-13')).toBe(false);
    expect(PICKERL_MONTH_PATTERN.test('05/2027')).toBe(false);
  });
});

describe('removePurchasePickerl', () => {
  it('removes only the records of that purchase inside the tenant', async () => {
    const deleteMany = jest.fn<(args: unknown) => Promise<unknown>>();
    const tx = {
      vehicleInspectionRecord: { deleteMany },
    } as unknown as Prisma.TransactionClient;

    await removePurchasePickerl({
      tx,
      tenantId: 'tenant-1',
      purchaseId: 'purchase-1',
    });

    expect(deleteMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', vehicle_purchase_id: 'purchase-1' },
    });
  });
});
