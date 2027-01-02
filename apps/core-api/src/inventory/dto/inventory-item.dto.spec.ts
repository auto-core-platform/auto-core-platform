import { describe, expect, it } from 'vitest';
import { type ClassConstructor, plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateInventoryItemDto } from './create-inventory-item.dto.js';
import { UpdateInventoryItemDto } from './update-inventory-item.dto.js';

const BASE = { cost_price: 1, retail_price: 2 };

async function failing(
  dto: ClassConstructor<object>,
  body: Record<string, unknown>,
): Promise<string[]> {
  const errors = await validate(plainToInstance(dto, body));
  return errors.map((error) => error.property);
}

const dtoClasses: [string, ClassConstructor<{ sku: string; name: string }>][] =
  [
    ['create', CreateInventoryItemDto],
    ['update', UpdateInventoryItemDto],
  ];

describe.each(dtoClasses)(
  'inventory %s DTO sku/name trimming (AUT-1463)',
  (_label, dto) => {
    it.each(['name', 'sku'])('rejects whitespace-only %s', async (field) => {
      const body = { sku: 'A-1', name: 'Filter', ...BASE, [field]: '   ' };
      expect(await failing(dto, body)).toEqual([field]);
    });

    it('trims surrounding whitespace of valid values', async () => {
      const body = { sku: '  A-1 ', name: ' Filter  ', ...BASE };
      const instance = plainToInstance(dto, body);
      expect(await validate(instance)).toEqual([]);
      expect(instance.sku).toBe('A-1');
      expect(instance.name).toBe('Filter');
    });
  },
);

describe('inventory update DTO revision (AUT-4435)', () => {
  const body = { sku: 'A-1', name: 'Filter', ...BASE };

  it.each([null, -1, 1.5])('rejects revision %s', async (revision) => {
    expect(
      await failing(UpdateInventoryItemDto, { ...body, revision }),
    ).toEqual(['revision']);
  });

  it.each([undefined, 0, 7])('accepts revision %s', async (revision) => {
    expect(
      await failing(UpdateInventoryItemDto, { ...body, revision }),
    ).toEqual([]);
  });
});
