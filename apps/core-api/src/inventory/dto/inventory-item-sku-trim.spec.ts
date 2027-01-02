import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { type ClassConstructor, plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { createGlobalValidationPipe } from '../../common/validation.pipe.js';
import { CreateInventoryItemDto } from './create-inventory-item.dto.js';
import { UpdateInventoryItemDto } from './update-inventory-item.dto.js';

const body = { name: 'n', cost_price: 1, retail_price: 2 };

describe('inventory item DTO SKU trimming (AUT-1461)', () => {
  const dtoClasses: [string, ClassConstructor<{ sku: string }>][] = [
    ['create', CreateInventoryItemDto],
    ['update', UpdateInventoryItemDto],
  ];

  it.each(dtoClasses)('trims the SKU on %s', (_name, cls) => {
    const dto = plainToInstance(cls, { ...body, sku: '  UIA-WS-01 ' });
    expect(dto.sku).toBe('UIA-WS-01');
  });

  it('rejects a whitespace-only SKU', async () => {
    const dto = plainToInstance(CreateInventoryItemDto, {
      ...body,
      sku: '   ',
    });
    const errors = await validate(dto);
    expect(errors.map((e) => e.property)).toContain('sku');
  });
});

describe('inventory item DTO coded text errors (AUT-2417)', () => {
  const pipe = createGlobalValidationPipe();
  const validate2 = (
    cls: typeof CreateInventoryItemDto | typeof UpdateInventoryItemDto,
    payload: unknown,
  ) =>
    pipe.transform(payload, { type: 'body', metatype: cls }).then(
      () => null,
      (e: unknown) => (e as BadRequestException).getResponse(),
    );
  const full = { sku: 'A-1', name: 'n', cost_price: 1, retail_price: 2 };
  const classes = [
    ['create', CreateInventoryItemDto],
    ['update', UpdateInventoryItemDto],
  ] as const;

  describe.each(classes)('%s', (_n, cls) => {
    it.each([
      ['sku', 'CATALOG_ITEM_SKU_BLANK'],
      ['name', 'CATALOG_ITEM_NAME_BLANK'],
    ])('rejects a whitespace-only %s with %s', async (field, code) => {
      expect(await validate2(cls, { ...full, [field]: '   ' })).toMatchObject({
        code: 'CATALOG_ITEM_VALIDATION_FAILED',
        field_issues: [{ field, code }],
      });
    });

    it('accepts SKU of 64 and name of 200 characters', async () => {
      expect(
        await validate2(cls, {
          ...full,
          sku: 's'.repeat(64),
          name: 'n'.repeat(200),
        }),
      ).toBeNull();
    });

    it.each([
      ['sku', 65, 'CATALOG_ITEM_SKU_TOO_LONG'],
      ['name', 201, 'CATALOG_ITEM_NAME_TOO_LONG'],
    ])('rejects %s of %i characters with %s', async (field, length, code) => {
      expect(
        await validate2(cls, { ...full, [field]: 'x'.repeat(length) }),
      ).toMatchObject({
        code: 'CATALOG_ITEM_VALIDATION_FAILED',
        field_issues: [{ field, code }],
      });
    });
  });
});
