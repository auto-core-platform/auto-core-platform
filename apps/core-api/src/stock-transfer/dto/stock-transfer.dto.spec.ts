import { describe, expect, it } from 'vitest';
import { type ClassConstructor, plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateStockTransferDto } from './stock-transfer.dto.js';

const FROM = '11111111-1111-4111-8111-111111111111';
const TO = '22222222-2222-4222-8222-222222222222';
const ITEM_A = '33333333-3333-4333-8333-333333333333';
const ITEM_B = '44444444-4444-4444-8444-444444444444';

async function errorsFor(
  lines: Array<{ catalogItemId: string; requestedQty: number }>,
) {
  const dto = plainToInstance(
    CreateStockTransferDto as ClassConstructor<object>,
    {
      fromSiteId: FROM,
      toSiteId: TO,
      lines,
    },
  );
  return validate(dto);
}

describe('CreateStockTransferDto lines', () => {
  it('accepts distinct catalog items', async () => {
    const errors = await errorsFor([
      { catalogItemId: ITEM_A, requestedQty: 1 },
      { catalogItemId: ITEM_B, requestedQty: 2 },
    ]);
    expect(errors).toHaveLength(0);
  });

  it('rejects the same catalogItemId twice', async () => {
    const errors = await errorsFor([
      { catalogItemId: ITEM_A, requestedQty: 1 },
      { catalogItemId: ITEM_A, requestedQty: 2 },
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('lines');
    expect(errors[0].constraints).toHaveProperty('arrayUnique');
  });
});
