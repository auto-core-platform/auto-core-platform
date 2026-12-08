import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateInventoryItemDto } from './create-inventory-item.dto.js';
import { UpdateInventoryItemDto } from './update-inventory-item.dto.js';

const body = { name: 'n', cost_price: 1, retail_price: 2 };

describe('inventory item DTO SKU trimming (AUT-1461)', () => {
  it.each([
    ['create', CreateInventoryItemDto],
    ['update', UpdateInventoryItemDto],
  ] as const)('trims the SKU on %s', (_name, cls) => {
    const dto = plainToInstance(cls, { ...body, sku: '  UIA-WS-01 ' });
    expect(dto.sku).toBe('UIA-WS-01');
  });

  it('rejects a whitespace-only SKU', async () => {
    const dto = plainToInstance(CreateInventoryItemDto, { ...body, sku: '   ' });
    const errors = await validate(dto);
    expect(errors.map((e) => e.property)).toContain('sku');
  });
});
