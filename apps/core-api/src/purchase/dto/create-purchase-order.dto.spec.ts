import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AddPurchaseOrderItemsDto } from './add-purchase-order-items.dto.js';

const validate_ = (items: unknown[]) =>
  validate(plainToInstance(AddPurchaseOrderItemsDto, { items }));

describe('PurchaseOrderItemDto unitCost (AUT-2327)', () => {
  it('accepts a line without unitCost (no purchase price known yet)', async () => {
    expect(await validate_([{ catalogItemId: 'cat-1', quantity: 1 }])).toEqual(
      [],
    );
  });

  it('accepts unitCost null the same as omitted', async () => {
    expect(
      await validate_([
        { catalogItemId: 'cat-1', quantity: 1, unitCost: null },
      ]),
    ).toEqual([]);
  });

  it('still rejects a negative unitCost', async () => {
    expect(
      await validate_([{ catalogItemId: 'cat-1', quantity: 1, unitCost: -1 }]),
    ).not.toEqual([]);
  });
});
