import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '../../common/validation.pipe.js';
import { CreateInventoryItemDto } from './create-inventory-item.dto.js';
import { UpdateInventoryItemDto } from './update-inventory-item.dto.js';

type Ctor = new () => object;
type Issue = { field: string; code: string };

async function run(cls: Ctor, overrides: Record<string, unknown>) {
  const pipe = createGlobalValidationPipe();
  try {
    await pipe.transform(
      { sku: 'SYN-1', name: 'Synthetic part', cost_price: 1, retail_price: 2, ...overrides },
      { type: 'body', metatype: cls },
    );
    return null;
  } catch (error) {
    return (error as BadRequestException).getResponse() as { code: string; field_issues: Issue[] };
  }
}

describe.each([
  ['create', CreateInventoryItemDto],
  ['update', UpdateInventoryItemDto],
])('inventory prices on %s (AUT-2495 R8)', (_name, cls) => {
  it('accepts a purchase price with 4 decimals (AUT-3264)', async () => {
    await expect(run(cls, { cost_price: 0.034 })).resolves.toBeNull();
    await expect(run(cls, { cost_price: 12.3456 })).resolves.toBeNull();
  });

  it.each([
    ['cost_price', 12.34567],
    ['retail_price', 12.345],
  ])('rejects %s %s with PRICE_TOO_PRECISE instead of rounding', async (field, price) => {
    const response = await run(cls, { [field]: price });
    expect(response?.code).toBe('PRICE_TOO_PRECISE');
    expect(response?.field_issues).toEqual(expect.arrayContaining([{ field, code: 'PRICE_TOO_PRECISE' }]));
  });

  it.each(['cost_price', 'retail_price'])('rejects %s 1e15 with PRICE_OUT_OF_RANGE', async (field) => {
    const response = await run(cls, { [field]: 1e15 });
    expect(response?.code).toBe('PRICE_OUT_OF_RANGE');
    expect(response?.field_issues).toEqual(expect.arrayContaining([{ field, code: 'PRICE_OUT_OF_RANGE' }]));
  });

  it.each([12.5, 9_999_999.99, 0])('accepts %s', async (value) => {
    expect(await run(cls, { cost_price: value, retail_price: value })).toBeNull();
  });

  it('rejects the first value above the maximum', async () => {
    expect((await run(cls, { retail_price: 10_000_000 }))?.code).toBe('PRICE_OUT_OF_RANGE');
  });

  it('answers a coded 400 for exponent notation instead of throwing', async () => {
    const response = await run(cls, { cost_price: 1e-7 });
    expect(response?.code).toBe('PRICE_TOO_PRECISE');
  });

  it.each([1e-9, 12.000000001, 1.005])('rejects the hidden extra decimals of %s', async (value) => {
    expect((await run(cls, { retail_price: value }))?.code).toBe('PRICE_TOO_PRECISE');
  });

  it('keeps rejecting a negative price', async () => {
    expect(await run(cls, { cost_price: -1 })).not.toBeNull();
  });
});
