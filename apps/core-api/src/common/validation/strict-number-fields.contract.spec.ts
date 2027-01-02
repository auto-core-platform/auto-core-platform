import { describe, expect, it } from 'vitest';
import type { Type } from '@nestjs/common';
import { WriteInventoryCountEntryDto } from '../../inventory-count/dto/inventory-count.dto.js';
import { CreatePurchaseInvoiceDto } from '../../purchase/dto/create-purchase-invoice.dto.js';
import { CreatePurchaseOrderDto } from '../../purchase/dto/create-purchase-order.dto.js';
import { UpdatePurchaseOrderItemDto } from '../../purchase/dto/update-purchase-order-item.dto.js';
import { ReceivePurchaseOrderDto } from '../../purchase/dto/receive-items.dto.js';
import { dtoRejection, runDto } from './dto-pipe.spec.support.js';

const ID = '550e8400-e29b-41d4-a716-446655440000';
const DATE = '2026-01-15';

type Case = {
  name: string;
  dto: Type<unknown>;
  field: string;
  body: (value: unknown) => unknown;
  valid: unknown;
};

const CASES: Case[] = [
  {
    name: 'inventory count quantity',
    dto: WriteInventoryCountEntryDto,
    field: 'quantity',
    body: (v) => ({ quantity: v }),
    valid: 8,
  },
  {
    name: 'purchase order quantity',
    dto: CreatePurchaseOrderDto,
    field: 'items.0.quantity',
    body: (v) => ({ vendorId: ID, items: [{ catalogItemId: ID, quantity: v }] }),
    valid: 2,
  },
  {
    name: 'purchase order unit cost',
    dto: CreatePurchaseOrderDto,
    field: 'items.0.unitCost',
    body: (v) => ({
      vendorId: ID,
      items: [{ catalogItemId: ID, quantity: 1, unitCost: v }],
    }),
    valid: 12.5,
  },
  {
    name: 'purchase order item update quantity',
    dto: UpdatePurchaseOrderItemDto,
    field: 'quantity',
    body: (v) => ({ quantity: v }),
    valid: 4,
  },
  {
    name: 'purchase order item update unit cost',
    dto: UpdatePurchaseOrderItemDto,
    field: 'unitCost',
    body: (v) => ({ unitCost: v }),
    valid: 12.5,
  },
  {
    name: 'goods receipt quantity',
    dto: ReceivePurchaseOrderDto,
    field: 'items.0.quantity',
    body: (v) => ({ items: [{ itemId: ID, quantity: v }] }),
    valid: 3,
  },
  {
    name: 'purchase invoice quantity',
    dto: CreatePurchaseInvoiceDto,
    field: 'items.0.quantity',
    body: (v) => invoice({ quantity: v, unitPrice: 1 }),
    valid: 10,
  },
  {
    name: 'purchase invoice unit price',
    dto: CreatePurchaseInvoiceDto,
    field: 'items.0.unitPrice',
    body: (v) => invoice({ quantity: 1, unitPrice: v }),
    valid: 12.5,
  },
];

function invoice(line: Record<string, unknown>) {
  return {
    vendorId: ID,
    vendorInvoiceNumber: 'R-1',
    invoiceDate: DATE,
    dueDate: DATE,
    items: [{ description: 'Teil', ...line }],
  };
}

type Issue = { field: string; code: string };

describe('numeric fields accept only JSON numbers (AUT-2690)', () => {
  describe.each(CASES)('$name', ({ dto, field, body, valid }) => {
    it.each(['2', '12.50', 'abc', 'x'])(
      'rejects the text %j with the type issue only',
      async (text) => {
        const response = (await dtoRejection(dto, body(text))) as {
          field_issues: Issue[];
        };
        expect(response.field_issues.filter((i) => i.field === field)).toEqual([
          { field, code: 'invalid_number' },
        ]);
      },
    );

    it('still accepts a JSON number unchanged', async () => {
      const input = body(valid);
      expect(JSON.parse(JSON.stringify(await runDto(dto, input)))).toEqual(
        input,
      );
    });
  });

  it('keeps the range issue for a real number below the minimum', async () => {
    const response = (await dtoRejection(WriteInventoryCountEntryDto, {
      quantity: -1,
    })) as { field_issues: Issue[] };
    expect(response.field_issues).toEqual([
      { field: 'quantity', code: 'too_small' },
    ]);
  });
});
