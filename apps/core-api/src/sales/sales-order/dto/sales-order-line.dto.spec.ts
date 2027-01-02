import { describe, expect, it } from 'vitest';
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

  describe('coded errors (AUT-2377)', () => {
    const responseOf = async (run: Promise<unknown>) =>
      (
        (await run.catch((e: unknown) => e)) as BadRequestException
      ).getResponse();

    it.each([
      [
        'quantity 0',
        { quantity: 0 },
        'SALES_ORDER_ITEM_QUANTITY_INVALID',
        'quantity',
      ],
      [
        'negative quantity',
        { quantity: -2 },
        'SALES_ORDER_ITEM_QUANTITY_INVALID',
        'quantity',
      ],
      [
        'negative unit price',
        { unit_price: -50 },
        'SALES_ORDER_ITEM_PRICE_NEGATIVE',
        'unit_price',
      ],
      [
        'empty description',
        { description: '' },
        'SALES_ORDER_ITEM_DESCRIPTION_REQUIRED',
        'description',
      ],
      [
        'whitespace description',
        { description: '   ' },
        'SALES_ORDER_ITEM_DESCRIPTION_REQUIRED',
        'description',
      ],
    ])(
      'create: %s names code, field and 1-based line',
      async (_n, patch, code, field) => {
        expect(
          await responseOf(create([line, { ...line, ...patch }])),
        ).toMatchObject({
          code,
          line: '2',
          field_issues: [{ field: `items.1.${field}`, code }],
        });
      },
    );

    it('update: quantity 0 names the code and the line', async () => {
      expect(
        await responseOf(update([{ ...line, quantity: 0 }])),
      ).toMatchObject({
        code: 'SALES_ORDER_ITEM_QUANTITY_INVALID',
        line: '1',
      });
    });

    it('keeps the valid boundaries: quantity 0.5 and price 0', async () => {
      const dto = (await create([
        { ...line, quantity: 0.5, unit_price: 0 },
      ])) as CreateSalesOrderDto;
      expect(dto.items[0]).toMatchObject({ quantity: 0.5, unit_price: 0 });
    });
  });
});

describe("customer's order number validation (AUT-4910)", () => {
  const withNumber = (payerOrderNumber: string) =>
    pipe.transform(
      { customer_id, items: [line], payerOrderNumber },
      { type: 'body', metatype: CreateSalesOrderDto },
    );

  it('takes 100 characters and refuses 101', async () => {
    await expect(withNumber('1'.repeat(100))).resolves.toBeDefined();
    await expect(withNumber('1'.repeat(101))).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
