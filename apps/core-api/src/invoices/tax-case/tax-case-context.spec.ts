import { describe, expect, it, jest } from '@jest/globals';
import { InvoiceTaxMode, type Prisma } from '@prisma/client';
import { loadTaxCaseContext } from './tax-case-context.js';

function load(serviceLines: number) {
  const count = jest
    .fn<(args: object) => Promise<number>>()
    .mockResolvedValue(serviceLines);
  const context = loadTaxCaseContext(
    { workshopTaskLineItem: { count } } as unknown as Prisma.TransactionClient,
    'tenant-1',
    {
      sales_order_id: null,
      workshop_order_id: 'order-1',
      vehicle_sale_id: null,
      tax_mode: InvoiceTaxMode.STANDARD,
      customer: { type: 'COMPANY', vat_id: null, address_country: 'DE' },
    },
    { country_iso: 'AT', vat_id: 'ATU12345678' },
    new Date(),
  );
  return { count, context };
}

describe('tax case of a workshop invoice (AUT-3330)', () => {
  it.each([
    [1, 'WORKSHOP_SERVICE'],
    [0, 'WORKSHOP_PARTS'],
  ])('with %s labour lines on the order it is %s', async (lines, kind) => {
    const { count, context } = load(lines);

    await expect(context).resolves.toMatchObject({ kind });
    expect(count).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        type: { not: 'PART' },
        workshop_task: { workshop_order_id: 'order-1' },
      },
    });
  });
});
