import { describe, expect, it, jest } from '@jest/globals';
import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { assertNotSettledVehiclePurchase } from './vehicle-payable-bill-guard.js';

function setup(
  sellerNumber: string,
  settled: { purchase_number: string } | null,
) {
  const updateMany = jest.fn(async () => ({ count: 1 }));
  const findFirst = jest.fn(async () => settled);
  const tx = {
    site: { findMany: async () => [{ id: 's1' }] },
    vehiclePurchase: {
      findMany: async () => [{ id: 'p1', seller_invoice_number: sellerNumber }],
      updateMany,
      findFirst,
    },
  } as unknown as Prisma.TransactionClient;
  const check = (linkedIds?: string[]) =>
    assertNotSettledVehiclePurchase(
      tx,
      't1',
      { vendor_id: 'v1', vendor_invoice_number: 'RE-100' },
      linkedIds,
    );
  return { check, updateMany, findFirst };
}

describe('supplier bill for an already settled vehicle purchase (AUT-4417)', () => {
  it('is refused and names the purchase', async () => {
    const { check, updateMany } = setup('re-100', { purchase_number: 'VP-1' });
    await expect(check()).rejects.toThrow(ConflictException);
    await expect(check()).rejects.toThrow('VP-1');
    expect(updateMany).toHaveBeenCalled();
  });

  it('AUT-4881: is refused for a purchase that a line names, whatever its number', async () => {
    const { check } = setup('RE-200', { purchase_number: 'VP-1' });
    await expect(check(['p1'])).rejects.toThrow('VP-1');
  });

  it('passes while the purchase is neither paid nor exported', async () => {
    await expect(setup('RE-100', null).check()).resolves.toBeUndefined();
  });

  it('ignores a purchase with another seller invoice number', async () => {
    const { check, findFirst } = setup('RE-200', { purchase_number: 'VP-1' });
    await expect(check()).resolves.toBeUndefined();
    expect(findFirst).not.toHaveBeenCalled();
  });
});
