import { describe, expect, it, jest } from '@jest/globals';
import { InvoiceTaxMode, type Prisma } from '@prisma/client';
import { loadTaxCaseContext } from './tax-case-context.js';

type Line = { type: 'PART' | 'LABOR' | 'FEE' };

function load(
  orders: { sales_order_id?: string; workshop_order_id?: string },
  lines: { workshop?: Line[]; salesLabour?: number },
) {
  const workshopCount = jest.fn((args: { where: Record<string, unknown> }) =>
    Promise.resolve(
      (lines.workshop ?? []).filter((line) => line.type === args.where.type)
        .length,
    ),
  );
  const salesCount = jest
    .fn<(args: object) => Promise<number>>()
    .mockResolvedValue(lines.salesLabour ?? 0);
  const context = loadTaxCaseContext(
    {
      workshopTaskLineItem: { count: workshopCount },
      salesOrderItem: { count: salesCount },
    } as unknown as Prisma.TransactionClient,
    'tenant-1',
    {
      sales_order_id: orders.sales_order_id ?? null,
      workshop_order_id: orders.workshop_order_id ?? null,
      vehicle_sale_id: null,
      tax_mode: InvoiceTaxMode.STANDARD,
      customer: { type: 'COMPANY', vat_id: null, address_country: 'DE' },
    },
    { country_iso: 'AT', vat_id: 'ATU12345678' },
    new Date(),
  );
  return { workshopCount, salesCount, context };
}

describe('document kind of a tax case (AUT-3330)', () => {
  it.each([
    ['parts and labour', [{ type: 'PART' }, { type: 'LABOR' }], 'SERVICE'],
    ['parts only', [{ type: 'PART' }], 'WORKSHOP_PARTS'],
    [
      'parts plus an automatic fee',
      [{ type: 'PART' }, { type: 'FEE' }],
      'WORKSHOP_PARTS',
    ],
  ] as const)('of a workshop order with %s', async (_name, lines, kind) => {
    const { workshopCount, context } = load(
      { workshop_order_id: 'order-1' },
      { workshop: [...lines] },
    );

    await expect(context).resolves.toMatchObject({ kind });
    expect(workshopCount).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        type: 'LABOR',
        workshop_task: { workshop_order_id: 'order-1' },
      },
    });
  });

  it.each([
    [1, 'SERVICE'],
    [0, 'SALES'],
  ])('of a sales order with %s labour lines', async (salesLabour, kind) => {
    const { salesCount, context } = load(
      { sales_order_id: 'so-1' },
      { salesLabour },
    );

    await expect(context).resolves.toMatchObject({ kind });
    expect(salesCount).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        sales_order_id: 'so-1',
        is_labor: true,
      },
    });
  });
});
