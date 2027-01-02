import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { WorkshopLineItemType } from '@prisma/client';
import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '../../common/validation.pipe.js';
import { ReplaceWorkshopTaskLineItemsDto } from './replace-workshop-task-line-items.dto.js';

async function validateQuantity(qty: number) {
  const dto = plainToInstance(ReplaceWorkshopTaskLineItemsDto, {
    expectedLineItemsVersion: 0,
    items: [
      {
        type: WorkshopLineItemType.PART,
        itemNo: 'PAD-1',
        description: 'Brake pad',
        qty,
        unitPrice: 10,
      },
    ],
  });

  return validate(dto);
}

describe('ReplaceWorkshopTaskLineItemsDto', () => {
  it.each([1.5, 0.001])('accepts quantity %s', async (qty) => {
    await expect(validateQuantity(qty)).resolves.toEqual([]);
  });

  it('rejects more than three decimal places', async () => {
    const errors = await validateQuantity(1.0001);

    expect(errors[0]?.children?.[0]?.children?.[0]?.constraints).toEqual(
      expect.objectContaining({ isNumber: expect.any(String) }),
    );
  });

  it('accepts zero so a cancelled line passes (the service rejects it on live lines)', async () => {
    const errors = await validateQuantity(0);

    expect(errors).toHaveLength(0);
  });

  it('rejects negative quantities', async () => {
    const errors = await validateQuantity(-1);

    expect(errors[0]?.children?.[0]?.children?.[0]?.constraints).toEqual(
      expect.objectContaining({ min: expect.any(String) }),
    );
  });
});

describe('ReplaceWorkshopTaskLineItemsDto itemNo (AUT-4399)', () => {
  const validateLine = (line: Record<string, unknown>) =>
    validate(
      plainToInstance(ReplaceWorkshopTaskLineItemsDto, {
        expectedLineItemsVersion: 0,
        items: [capLine(line)],
      }),
    );
  const id = '3f2b8c1a-9d4e-4b7a-8c5f-1a2b3c4d5e6f';

  it('passes an existing line without a number to the service', async () => {
    await expect(validateLine({ id, itemNo: '' })).resolves.toEqual([]);
  });

  it.each([
    ['a new line with an empty number', { itemNo: '' }],
    ['a new line without the field', { itemNo: undefined }],
    ['an existing line without the field', { id, itemNo: undefined }],
  ])('refuses %s', async (_name, line) => {
    await expect(validateLine(line)).resolves.toHaveLength(1);
  });
});

type FieldIssue = { field: string; code: string };

function capLine(overrides: Record<string, unknown>) {
  return {
    type: 'PART',
    itemNo: 'SYN-1',
    description: 'Synthetic part',
    qty: 1,
    unitPrice: 10,
    ...overrides,
  };
}

async function run(overrides: Record<string, unknown>) {
  const pipe = createGlobalValidationPipe();
  try {
    await pipe.transform(
      { expectedLineItemsVersion: 1, items: [capLine(overrides)] },
      { type: 'body', metatype: ReplaceWorkshopTaskLineItemsDto },
    );
    return null;
  } catch (error) {
    return error as BadRequestException;
  }
}

function coded(error: BadRequestException | null) {
  return error?.getResponse() as { code: string; field_issues: FieldIssue[] };
}

describe('workshop line item caps stay within the column precision (AUT-2495)', () => {
  it.each([
    ['unitPrice', 1e12, 'LINE_ITEM_PRICE_TOO_LARGE'],
    ['grossUnitPrice', 1e10, 'LINE_ITEM_PRICE_TOO_LARGE'],
    ['internalCostRate', 1e12, 'LINE_ITEM_PRICE_TOO_LARGE'],
    ['qty', 1e15, 'LINE_ITEM_QUANTITY_TOO_LARGE'],
    ['qty', 1e9, 'LINE_ITEM_QUANTITY_TOO_LARGE'],
    ['standardAw', 1e12, 'LINE_ITEM_HOURS_TOO_LARGE'],
    ['actualHours', 1e12, 'LINE_ITEM_HOURS_TOO_LARGE'],
  ])(
    'answers 400 %s=%s with %s and a field issue',
    async (field, value, code) => {
      const error = await run({ [field]: value });
      expect(error).toBeInstanceOf(BadRequestException);
      expect(error?.getStatus()).toBe(400);
      expect(coded(error).code).toBe(code);
      expect(coded(error).field_issues).toEqual(
        expect.arrayContaining([{ field: `items.0.${field}`, code }]),
      );
    },
  );

  it.each([
    ['unitPrice', 99_999_999.99],
    ['grossUnitPrice', 99_999_999.99],
    ['internalCostRate', 99_999_999.99],
    ['qty', 9_999_999.999],
    ['standardAw', 99_999_999.99],
    ['actualHours', 99_999_999.99],
  ])('accepts the column maximum for %s', async (field, value) => {
    const error = await run({ [field]: value });
    expect(error).toBeNull();
  });

  it('rejects the first value above the maximum', async () => {
    const error = await run({ unitPrice: 100_000_000 });
    expect(coded(error).code).toBe('LINE_ITEM_PRICE_TOO_LARGE');
  });

  it('keeps rejecting a negative price with 400', async () => {
    const error = await run({ unitPrice: -1 });
    expect(error?.getStatus()).toBe(400);
  });
});
