import { describe, expect, it, vi } from 'vitest';
import {
  CostBearer,
  Prisma,
  VehicleSaleLineType,
  WorkshopLineItemType,
} from '@prisma/client';
import {
  invoiceLineReferences,
  isQuantityReplacedByGoodwillSplit,
  loadInvoiceDocumentReferences,
  loadSaleLineReferences,
  pickDocumentReferences,
} from './invoice-document-references.helpers.js';
import { splitGoodwillLine } from './invoice-split.helpers.js';

const noSource = {
  customer_id: 'company-1',
  workshop_order_id: null,
  sales_order_id: null,
  vehicle_sale_id: null,
  vehicle: null,
};

const tx = (rows: {
  workshopOrder?: object | null;
  salesOrder?: object | null;
  vehicleSale?: object | null;
}) =>
  Object.fromEntries(
    Object.entries(rows).map(([model, row]) => [
      model,
      { findFirst: vi.fn(() => Promise.resolve(row)) },
    ]),
  ) as unknown as Prisma.TransactionClient;

describe('loadInvoiceDocumentReferences (AUT-4423)', () => {
  it('looks the order up in the tenant and the authorized sites only', async () => {
    const client = tx({ workshopOrder: null });

    await loadInvoiceDocumentReferences(client, 'tenant-a', ['site-1'], {
      ...noSource,
      workshop_order_id: 'o1',
    });

    expect(client.workshopOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'o1',
          tenant_id: 'tenant-a',
          site_id: { in: ['site-1'] },
        },
      }),
    );
  });

  it('reads order number and mileage of a workshop order, 0 km included', async () => {
    await expect(
      loadInvoiceDocumentReferences(
        tx({ workshopOrder: { order_number: 'AU-7', odometer: 0 } }),
        'tenant-a',
        ['site-1'],
        { ...noSource, workshop_order_id: 'o1' },
      ),
    ).resolves.toEqual({ order_number: 'AU-7', mileage: 0 });
  });

  it('adds no mileage field when none was captured', async () => {
    await expect(
      loadInvoiceDocumentReferences(
        tx({ workshopOrder: { order_number: 'AU-7', odometer: null } }),
        'tenant-a',
        ['site-1'],
        { ...noSource, workshop_order_id: 'o1' },
      ),
    ).resolves.toEqual({ order_number: 'AU-7' });
  });

  it('reads the order number of a sales order', async () => {
    await expect(
      loadInvoiceDocumentReferences(
        tx({ salesOrder: { order_number: 'SO-1001' } }),
        'tenant-a',
        ['site-1'],
        { ...noSource, sales_order_id: 's1' },
      ),
    ).resolves.toEqual({ order_number: 'SO-1001' });
  });

  it.each([
    [
      "adds the customer's order number",
      {
        order_number: 'SO-1',
        customer_id: 'company-1',
        payer_order_number: 'PO-1',
      },
      { order_number: 'SO-1', customer_order_number: 'PO-1' },
    ],
    [
      "prints only the customer's number of the hidden order of a free invoice",
      {
        order_number: 'FREE-1',
        invoice_only: true,
        customer_id: 'company-1',
        payer_order_number: 'PO-1',
      },
      { customer_order_number: 'PO-1' },
    ],
    [
      'omits an empty number',
      {
        order_number: 'SO-1',
        customer_id: 'company-1',
        payer_order_number: '',
      },
      { order_number: 'SO-1' },
    ],
    [
      'prints the number for the bill-to of the order',
      {
        order_number: 'SO-1',
        customer_id: 'private-1',
        bill_to_customer_id: 'company-1',
        payer_order_number: 'PO-1',
      },
      { order_number: 'SO-1', customer_order_number: 'PO-1' },
    ],
    [
      'omits the number when the invoice goes to somebody else than the order recipient',
      {
        order_number: 'SO-1',
        customer_id: 'company-1',
        bill_to_customer_id: 'company-2',
        payer_order_number: 'PO-1',
      },
      { order_number: 'SO-1' },
    ],
  ])('%s (AUT-4910)', async (_name, salesOrder, expected) => {
    const references = await loadInvoiceDocumentReferences(
      tx({ salesOrder }),
      'tenant-a',
      ['site-1'],
      { ...noSource, sales_order_id: 's1' },
    );

    expect(references).toStrictEqual(expected);
    expect(pickDocumentReferences(references)).toStrictEqual(expected);
  });

  it('reads sale number, mileage and first registration of a sold car', async () => {
    await expect(
      loadInvoiceDocumentReferences(
        tx({ vehicleSale: { sale_number: 'VK-3' } }),
        'tenant-a',
        ['site-1'],
        {
          ...noSource,
          vehicle_sale_id: 'v1',
          vehicle: {
            mileage: 81_500,
            first_registration_date: new Date('2019-03-01T00:00:00.000Z'),
          },
        },
      ),
    ).resolves.toEqual({
      order_number: 'VK-3',
      mileage: 81_500,
      first_registration_date: '2019-03-01',
    });
  });

  it('adds nothing without a source document', async () => {
    await expect(
      loadInvoiceDocumentReferences(tx({}), 'tenant-a', ['site-1'], noSource),
    ).resolves.toEqual({});
  });
});

describe('invoiceLineReferences (AUT-4423)', () => {
  const line = {
    catalogItem: null,
    workshopLineType: null,
    workshopItemNo: null,
    workshopDescription: null,
    saleLineType: null,
    shopSupplies: false,
    quantityReplaced: false,
  };
  const oil = { sku: 'OIL-5W30', unit: 'l' };

  it.each([
    [
      'a workshop part in liters',
      {
        catalogItem: oil,
        workshopLineType: WorkshopLineItemType.PART,
        workshopItemNo: 'OIL-5W30',
      },
      { unit: 'l', part_number: 'OIL-5W30' },
    ],
    [
      'labor, without a part number',
      {
        workshopLineType: WorkshopLineItemType.LABOR,
        workshopItemNo: 'LAB-1',
      },
      { unit: 'h' },
    ],
    [
      'a fixed-price labor line, counted in pieces (AUT-4352)',
      { workshopLineType: WorkshopLineItemType.LABOR, fixedPrice: true },
      { unit: 'pcs' },
    ],
    [
      'a sales line of a catalog part',
      { catalogItem: oil },
      { unit: 'l', part_number: 'OIL-5W30' },
    ],
    [
      'a typed part without a catalog article',
      {
        workshopLineType: WorkshopLineItemType.PART,
        workshopItemNo: 'X-99',
      },
      { part_number: 'X-99' },
    ],
    [
      'a part line that only has the placeholder number',
      {
        workshopLineType: WorkshopLineItemType.PART,
        workshopItemNo: 'PART',
      },
      {},
    ],
    [
      'a fee',
      {
        workshopLineType: WorkshopLineItemType.FEE,
        workshopItemNo: 'GEB',
      },
      {},
    ],
    ['shop supplies', { shopSupplies: true }, {}],
    [
      'a typed part whose text was stored as number and description',
      {
        workshopLineType: WorkshopLineItemType.PART,
        workshopItemNo: 'Dichtung vorne',
        workshopDescription: 'dichtung Vorne ',
      },
      {},
    ],
    [
      'a sold car',
      { saleLineType: VehicleSaleLineType.VEHICLE },
      { unit: 'pcs' },
    ],
    [
      'a sale accessory from the parts store',
      { saleLineType: VehicleSaleLineType.ACCESSORY, catalogItem: oil },
      { unit: 'l', part_number: 'OIL-5W30' },
    ],
    [
      'a typed sale accessory',
      { saleLineType: VehicleSaleLineType.ACCESSORY },
      {},
    ],
    ['a fitting', { saleLineType: VehicleSaleLineType.FITTING }, {}],
    ['a free text line', {}, {}],
  ])('describes %s', (_name, source, expected) => {
    expect(invoiceLineReferences({ ...line, ...source })).toEqual(expected);
  });

  it.each([
    ['a labor line', WorkshopLineItemType.LABOR, '3', '99.99'],
    ['a part in liters', WorkshopLineItemType.PART, '4.9', '12.35'],
  ])(
    'prints no unit when a goodwill split books %s as 1 x amount',
    (_name, type, quantity, unitPrice) => {
      const source = {
        quantity: new Prisma.Decimal(quantity),
        cost_bearer: null,
        workshop_task: { cost_bearer: CostBearer.GOODWILL },
      };
      const split = splitGoodwillLine({
        type,
        quantity: source.quantity,
        unit_price: new Prisma.Decimal(unitPrice),
        customer_share_pct: new Prisma.Decimal(33),
      } as unknown as Parameters<typeof splitGoodwillLine>[0]);
      const billed = new Prisma.Decimal(split.customer!.quantity);
      expect(billed.toString()).toBe('1');

      const quantityReplaced = isQuantityReplacedByGoodwillSplit(
        billed,
        source,
      );

      expect(
        invoiceLineReferences({
          ...line,
          catalogItem: oil,
          workshopLineType: type,
          quantityReplaced,
        }),
      ).not.toHaveProperty('unit');
    },
  );

  it('keeps the unit when the split keeps the quantity', () => {
    expect(
      isQuantityReplacedByGoodwillSplit(new Prisma.Decimal(3), {
        quantity: new Prisma.Decimal(3),
        cost_bearer: CostBearer.GOODWILL,
        workshop_task: { cost_bearer: null },
      }),
    ).toBe(false);
  });
});

describe('loadSaleLineReferences (AUT-4423)', () => {
  const sale = (lines: object[]) =>
    ({
      vehicleSaleLine: { findMany: vi.fn(() => Promise.resolve(lines)) },
    }) as unknown as Prisma.TransactionClient;
  const article = { sku: 'BAR-1', unit: 'm' };
  const row = (
    line_type: VehicleSaleLineType,
    catalog_item = null as object | null,
  ) => ({
    line_type,
    catalog_item,
  });

  it('matches the items to the sale lines, discounts left out', async () => {
    const at = await loadSaleLineReferences(
      sale([
        row(VehicleSaleLineType.VEHICLE),
        row(VehicleSaleLineType.DISCOUNT),
        row(VehicleSaleLineType.ACCESSORY, article),
        row(VehicleSaleLineType.FITTING),
      ]),
      'tenant-a',
      'sale-1',
    );

    expect(at(1)).toEqual({
      saleLineType: VehicleSaleLineType.ACCESSORY,
      catalogItem: article,
    });
    expect(at(2)?.saleLineType).toBe(VehicleSaleLineType.FITTING);
  });

  it('treats every item of a sale without further lines as the car', async () => {
    const at = await loadSaleLineReferences(sale([]), 'tenant-a', 'sale-1');

    expect(at(0)?.saleLineType).toBe(VehicleSaleLineType.VEHICLE);
  });
});
