import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '../../../common/validation.pipe.js';
import { CreateSalesOrderDto } from './create-sales-order.dto.js';
import { UpdateSalesOrderDto } from './update-sales-order.dto.js';

const line = {
  catalog_item_id: '8f14e45f-ceea-4e67-9a1a-2b0b2f0c1a11',
  description: 'Ölfilter',
  quantity: 2,
  unit_price: 10,
  tax_rate: 20,
};
const customer_id = '2c26b46b-68ff-4c1c-9a3f-0a9b5c1f3e22';

const pipe = createGlobalValidationPipe();
const create = (items: unknown[]) =>
  pipe.transform(
    { customer_id, items },
    { type: 'body', metatype: CreateSalesOrderDto },
  );
const update = (items: unknown[]) =>
  pipe.transform({ items }, { type: 'body', metatype: UpdateSalesOrderDto });

describe('sales order line validation', () => {
  it('accepts a valid line and trims the description', async () => {
    const dto = (await create([
      { ...line, description: '  Ölfilter  ', unit_price: 0 },
    ])) as CreateSalesOrderDto;
    expect(dto.items[0].description).toBe('Ölfilter');
    expect(dto.items[0].unit_price).toBe(0);
  });

  it.each([
    ['quantity 0', { quantity: 0 }],
    ['negative quantity', { quantity: -2 }],
    ['negative unit price', { unit_price: -50 }],
    ['empty description', { description: '' }],
    ['whitespace description', { description: '   ' }],
  ])('rejects %s on create with 400', async (_name, patch) => {
    await expect(create([{ ...line, ...patch }])).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it.each([
    ['quantity 0', { quantity: 0 }],
    ['negative unit price', { unit_price: -10 }],
    ['whitespace description', { description: '   ' }],
  ])('rejects %s on update with 400', async (_name, patch) => {
    await expect(update([{ ...line, ...patch }])).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
