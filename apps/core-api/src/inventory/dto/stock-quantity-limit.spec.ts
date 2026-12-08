import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { WriteInventoryCountEntryDto } from '../../inventory-count/dto/inventory-count.dto.js';
import { AdjustInventoryStockDto } from './adjust-inventory-stock.dto.js';
import { MoveInventoryStockDto } from './move-inventory-stock.dto.js';
import { ReceiveInventoryStockDto } from './receive-inventory-stock.dto.js';
import { MAX_STOCK_QUANTITY_PER_BOOKING } from './stock-quantity-limit.js';

const id = '3f0c2c0e-5b1c-4c55-9d53-0a2f6f0c9a11';

async function quantityErrors(
  cls: new () => object,
  body: Record<string, unknown>,
): Promise<string[]> {
  const errors = await validate(plainToInstance(cls, body));
  return errors.filter((e) => e.property === 'quantity').map((e) => e.property);
}

describe('stock quantity upper bound', () => {
  const tooBig = 99_999_999;

  it('rejects oversized receive quantity', async () => {
    expect(
      await quantityErrors(ReceiveInventoryStockDto, {
        locationId: id,
        quantity: tooBig,
      }),
    ).toHaveLength(1);
  });

  it('accepts receive quantity at the cap', async () => {
    expect(
      await quantityErrors(ReceiveInventoryStockDto, {
        locationId: id,
        quantity: MAX_STOCK_QUANTITY_PER_BOOKING,
      }),
    ).toHaveLength(0);
  });

  it.each([tooBig, -tooBig])('rejects oversized adjust %s', async (q) => {
    expect(
      await quantityErrors(AdjustInventoryStockDto, {
        locationId: id,
        quantity: q,
        reason: 'OTHER',
      }),
    ).toHaveLength(1);
  });

  it('rejects oversized move quantity', async () => {
    expect(
      await quantityErrors(MoveInventoryStockDto, {
        fromLocationId: id,
        toLocationId: id,
        quantity: tooBig,
      }),
    ).toHaveLength(1);
  });

  it('rejects oversized count entry and accepts a normal one', async () => {
    expect(
      await quantityErrors(WriteInventoryCountEntryDto, { quantity: tooBig }),
    ).toHaveLength(1);
    expect(
      await quantityErrors(WriteInventoryCountEntryDto, { quantity: 8 }),
    ).toHaveLength(0);
  });
});
