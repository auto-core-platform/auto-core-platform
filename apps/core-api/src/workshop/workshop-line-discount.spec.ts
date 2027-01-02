import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { keepFlatDiscountShare } from './workshop-line-discount.js';

const d = (value: number) => new Prisma.Decimal(value);

describe('keepFlatDiscountShare (AUT-3889)', () => {
  const run = async (newQuantity: number) => {
    const updateMany = vi.fn<(args: unknown) => Promise<unknown>>();
    const findFirst = vi.fn(async () => ({
      quantity: d(10),
      line_discount_value: d(150),
    }));
    const tx = { workshopTaskLineItem: { findFirst, updateMany } };
    await keepFlatDiscountShare(
      tx as unknown as Prisma.TransactionClient,
      't-1',
      'line-1',
      d(newQuantity),
    );
    return updateMany;
  };

  it('keeps the share of the units that stay', async () => {
    expect(await run(2)).toHaveBeenCalledWith({
      where: { tenant_id: 't-1', id: 'line-1' },
      data: { line_discount_value: d(30) },
    });
  });

  it.each([
    ['unchanged', 10],
    ['cancelled', 0],
  ])('leaves the discount of an %s line', async (_, quantity) => {
    expect(await run(quantity)).not.toHaveBeenCalled();
  });
});
