import { Prisma } from '@prisma/client';
import { recordCountEntry } from '../inventory-count/inventory-count-entry.js';
import { validateCatalogItemsForVendor } from '../purchase/purchase-order-guards.helpers.js';
import { aggregateAndValidateReceiptItems } from '../purchase/purchase-receipt.helpers.js';

/**
 * AUT-2553: every quantity entry on the booking paths rejects fractions for whole-number units
 * (STOCK_QUANTITY_NOT_WHOLE) and keeps l/m/kg decimal. The ledger, stock-move, transfer and ATP
 * paths have their own specs next to the code.
 */
type BookingPath = (unit: string, quantity: number) => Promise<unknown> | void;

const countEntry: BookingPath = (unit, quantity) => {
  const tx = {
    inventoryCountLine: {
      findFirstOrThrow: jest.fn().mockResolvedValue({ catalog_item: { unit } }),
      update: jest.fn(),
    },
    inventoryTransaction: {
      aggregate: jest.fn().mockResolvedValue({ _max: { seq: null } }),
    },
    inventoryCountEntry: { create: jest.fn() },
  };
  return recordCountEntry(
    tx as never,
    { tenantId: 't-1', siteId: 's-1' },
    {
      lineId: 'line-1',
      quantity: new Prisma.Decimal(quantity),
      userId: null,
      installationId: null,
    },
  );
};

const purchaseOrderLine: BookingPath = (unit, quantity) =>
  validateCatalogItemsForVendor(
    [{ catalogItemId: 'i-1', quantity }],
    new Map([
      ['i-1', { id: 'i-1', unit, brand: null, brand_id: null }],
    ]) as never,
    { name: 'Vendor', supportedBrands: [] },
  );

const goodsReceipt: BookingPath = (unit, quantity) => {
  const poItem = {
    id: 'poi-1',
    catalog_item_id: 'i-1',
    quantity: 100,
    quantity_received: 0,
    unit_cost: null,
    catalog_item: { sku: 'SKU', unit },
  };
  aggregateAndValidateReceiptItems(
    [{ itemId: 'poi-1', quantity }],
    [poItem],
    new Map([['poi-1', poItem]]),
  );
};

const PATHS: ReadonlyArray<[string, BookingPath]> = [
  ['inventory count entry', countEntry],
  ['purchase order line', purchaseOrderLine],
  ['goods receipt', goodsReceipt],
];

describe('booking paths reject fractions for whole units (AUT-2553)', () => {
  describe.each(PATHS)('%s', (_name, run) => {
    it.each(['pcs', 'set'])('rejects 0.5 %s with 400', async (unit) => {
      await expect(
        Promise.resolve().then(() => run(unit, 0.5)),
      ).rejects.toMatchObject({
        response: { code: 'STOCK_QUANTITY_NOT_WHOLE' },
        status: 400,
      });
    });

    it('accepts a whole piece quantity', async () => {
      await expect(
        Promise.resolve().then(() => run('pcs', 13)),
      ).resolves.not.toThrow();
    });

    it.each(['l', 'kg', 'm'])('accepts 2.5 %s', async (unit) => {
      await expect(
        Promise.resolve().then(() => run(unit, 2.5)),
      ).resolves.not.toThrow();
    });
  });
});
