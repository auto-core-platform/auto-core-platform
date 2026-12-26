import { jest } from '@jest/globals';
import { WorkshopLineItemType, type Prisma } from '@prisma/client';
import {
  invoiceLineReferences,
  loadInvoiceDocumentReferences,
} from './invoice-document-references.helpers.js';

const noSource = {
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
      { findFirst: jest.fn(() => Promise.resolve(row)) },
    ]),
  ) as unknown as Prisma.TransactionClient;

describe('loadInvoiceDocumentReferences (AUT-4423)', () => {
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
    vehicleSale: false,
    shopSupplies: false,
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
    ['a vehicle sale line', { vehicleSale: true }, { unit: 'pcs' }],
    ['a free text line', {}, {}],
  ])('describes %s', (_name, source, expected) => {
    expect(invoiceLineReferences({ ...line, ...source })).toEqual(expected);
  });
});
