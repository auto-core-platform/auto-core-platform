import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException, type Type } from '@nestjs/common';
import { createGlobalValidationPipe } from '../../common/validation.pipe.js';
import { AddPurchaseOrderItemsDto } from './add-purchase-order-items.dto.js';
import { CreatePurchaseInvoiceDto } from './create-purchase-invoice.dto.js';
import { CreatePurchaseOrderDto } from './create-purchase-order.dto.js';
import {
  FindPurchaseInvoicesQueryDto,
  PurchaseInvoiceCountQueryDto,
} from './find-purchase-invoices-query.dto.js';
import { FindPurchaseOrdersQueryDto } from './find-purchase-orders-query.dto.js';
import { ReceivePurchaseOrderDto } from './receive-items.dto.js';

const pipe = createGlobalValidationPipe();
const check = (
  metatype: Type<unknown>,
  body: unknown,
  type: 'body' | 'query' = 'body',
) => pipe.transform(body, { type, metatype });
const rejection = async (
  metatype: Type<unknown>,
  body: unknown,
  type: 'body' | 'query' = 'body',
) => {
  const error = await check(metatype, body, type).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(BadRequestException);
  return (error as BadRequestException).getResponse();
};

const UUID = '550e8400-e29b-41d4-a716-446655440000';
const line = { description: 'Bremsscheibe', quantity: 1, unitPrice: 10 };
const invoice = {
  vendorId: UUID,
  vendorInvoiceNumber: 'RE-1',
  invoiceDate: '2027-01-10',
  dueDate: '2027-02-10',
  items: [line],
};

describe('purchase list status filter (AUT-2574 A6)', () => {
  it.each([
    ['invoice offset/cursor list', FindPurchaseInvoicesQueryDto],
    ['invoice capped count', PurchaseInvoiceCountQueryDto],
    ['order list, cursor, count', FindPurchaseOrdersQueryDto],
  ])('%s: status=FOO is LIST_STATUS_INVALID', async (_name, dto) => {
    const response = await rejection(dto, { status: 'FOO' }, 'query');
    expect(response).toMatchObject({
      code: 'LIST_STATUS_INVALID',
      field_issues: [{ field: 'status', code: 'LIST_STATUS_INVALID' }],
    });
    // Anti-criterion: no ORM class name, path or source text in the answer.
    expect(JSON.stringify(response)).not.toMatch(
      /Prisma|\.ts|node_modules|Invalid .* invocation/,
    );
  });

  it('accepts every real bill status and no status at all', async () => {
    await expect(
      check(FindPurchaseInvoicesQueryDto, { status: 'POSTED' }, 'query'),
    ).resolves.toMatchObject({ status: 'POSTED' });
    await expect(
      check(FindPurchaseInvoicesQueryDto, {}, 'query'),
    ).resolves.toBeDefined();
  });
});

describe('purchase dates are calendar days (AUT-2574 A11)', () => {
  it.each(['dueDate', 'invoiceDate', 'skontoDeadline'])(
    '%s 2027-02-30 is a 400 DATE_INVALID, never moved to March',
    async (field) => {
      const response = await rejection(CreatePurchaseInvoiceDto, {
        ...invoice,
        [field]: '2027-02-30',
      });
      expect(response).toMatchObject({
        code: 'DATE_INVALID',
        field_issues: [{ field, code: 'DATE_INVALID' }],
      });
    },
  );

  it('accepts 29 February of a leap year', async () => {
    await expect(
      check(CreatePurchaseInvoiceDto, { ...invoice, dueDate: '2028-02-29' }),
    ).resolves.toMatchObject({ dueDate: '2028-02-29' });
  });

  it('receivedOn 2027-02-30 is a 400', async () => {
    const response = await rejection(ReceivePurchaseOrderDto, {
      items: [{ itemId: UUID, quantity: 1 }],
      receivedOn: '2027-02-30',
    });
    expect(response).toMatchObject({ code: 'DATE_INVALID' });
  });

  it('no purchase DTO uses the lenient IsDateString', () => {
    const dir = join(import.meta.dirname);
    const offenders = readdirSync(dir)
      .filter((f) => f.endsWith('.dto.ts'))
      .filter((f) => /IsDateString/.test(readFileSync(join(dir, f), 'utf8')));
    expect(offenders).toEqual([]);
  });
});

describe('purchase text lengths (AUT-2574 A18)', () => {
  it('bill number: 64 characters pass, 65 are PURCHASE_FIELD_TOO_LONG', async () => {
    await expect(
      check(CreatePurchaseInvoiceDto, {
        ...invoice,
        vendorInvoiceNumber: 'x'.repeat(64),
      }),
    ).resolves.toBeDefined();
    const response = await rejection(CreatePurchaseInvoiceDto, {
      ...invoice,
      vendorInvoiceNumber: 'x'.repeat(65),
    });
    expect(response).toMatchObject({
      code: 'PURCHASE_FIELD_TOO_LONG',
      field_issues: [
        { field: 'vendorInvoiceNumber', code: 'PURCHASE_FIELD_TOO_LONG' },
      ],
    });
  });

  it('line description: 500 pass, 501 are PURCHASE_FIELD_TOO_LONG', async () => {
    await expect(
      check(CreatePurchaseInvoiceDto, {
        ...invoice,
        items: [{ ...line, description: 'y'.repeat(500) }],
      }),
    ).resolves.toBeDefined();
    const response = await rejection(CreatePurchaseInvoiceDto, {
      ...invoice,
      items: [{ ...line, description: 'y'.repeat(501) }],
    });
    expect(response).toMatchObject({
      code: 'PURCHASE_FIELD_TOO_LONG',
      field_issues: [
        { field: 'items.0.description', code: 'PURCHASE_FIELD_TOO_LONG' },
      ],
    });
  });
});

describe('purchase item lists need a line (AUT-2574 A10)', () => {
  it('empty receipt is PURCHASE_RECEIPT_ITEMS_REQUIRED', async () => {
    expect(
      await rejection(ReceivePurchaseOrderDto, { items: [] }),
    ).toMatchObject({ code: 'PURCHASE_RECEIPT_ITEMS_REQUIRED' });
  });

  it.each([
    ['create order', CreatePurchaseOrderDto, { vendorId: UUID, items: [] }],
    ['add items', AddPurchaseOrderItemsDto, { items: [] }],
  ])(
    '%s with items: [] is PURCHASE_ORDER_ITEMS_REQUIRED',
    async (_n, dto, body) => {
      expect(await rejection(dto, body)).toMatchObject({
        code: 'PURCHASE_ORDER_ITEMS_REQUIRED',
      });
    },
  );
});
