import { describe, expect, it, vi } from 'vitest';
import { LocationType, Prisma, TransactionType } from '@prisma/client';
import { recordCountEntry } from '../inventory-count/inventory-count-entry.js';
import { validateCatalogItemsForVendor } from '../purchase/purchase-order-guards.helpers.js';
import { executeUpdatePurchaseOrderItem } from '../purchase/purchase-order-mutation.helpers.js';
import { aggregateAndValidateReceiptItems } from '../purchase/purchase-receipt.helpers.js';

import { AtpService } from './atp.service.js';
import { LedgerService } from './ledger.service.js';

/**
 * AUT-2553: every quantity entry on the booking paths rejects fractions for whole-number units
 * (STOCK_QUANTITY_NOT_WHOLE) and keeps l/m/kg decimal. Paths without an own early check book through
 * `LedgerService.recordTransactions`, whose result check is their guard.
 */
type BookingPath = (unit: string, quantity: number) => Promise<unknown> | void;

const countEntry: BookingPath = (unit, quantity) => {
  const tx = {
    inventoryCountLine: {
      findFirstOrThrow: vi.fn().mockResolvedValue({ catalog_item: { unit } }),
      update: vi.fn(),
    },
    inventoryTransaction: {
      aggregate: vi.fn().mockResolvedValue({ _max: { seq: null } }),
    },
    inventoryCountEntry: { create: vi.fn() },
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

const purchaseOrderLineUpdate: BookingPath = async (unit, quantity) => {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    purchaseOrder: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'po-1',
        status: 'DRAFT',
        items: [
          {
            id: 'poi-1',
            catalog_item_id: 'i-1',
            quantity: 1,
            quantity_received: 0,
            parts_reservation: null,
          },
        ],
      }),
    },
    catalogItem: { findFirst: vi.fn().mockResolvedValue({ unit }) },
    purchaseOrderItem: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  await executeUpdatePurchaseOrderItem(
    tx as never,
    'po-1',
    'poi-1',
    't-1',
    's-1',
    { quantity },
  ).catch((error: unknown) => {
    // Only the whole-unit rejection matters here; later steps need a full DB.
    if ((error as { response?: { code?: string } }).response?.code) throw error;
  });
};

/** Books `quantity` into an empty bin through the real ledger service. */
function viaLedger(type: TransactionType): BookingPath {
  return async (unit, quantity) => {
    const tx = {
      user: { findFirst: vi.fn().mockResolvedValue({ id: 'u-1' }) },
      storageLocation: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: 'bin-1', site_id: 's-1', type: LocationType.bin, name: 'B' },
          ]),
      },
      inventoryTransaction: {
        createManyAndReturn: vi
          .fn()
          .mockResolvedValue([{ id: 'x-1', seq: 1n }]),
      },
      inventoryStock: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            {
              id: 'st-1',
              catalog_item_id: 'i-1',
              location_id: 'bin-1',
              quantity_on_hand: new Prisma.Decimal(quantity),
            },
          ]),
        createMany: vi.fn(),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      catalogItem: {
        findMany: vi.fn().mockResolvedValue([{ id: 'i-1', unit }]),
      },
    };
    const service = new LedgerService(
      tx as never,
      { getTenantId: vi.fn().mockResolvedValue('t-1') } as never,
      { listAuthorizedSiteIds: vi.fn().mockResolvedValue(['s-1']) } as never,
      {
        prepareAndLockBatch: vi.fn().mockResolvedValue({
          stampedCostBasisByIndex: [null],
          commit: vi.fn(),
        }),
      } as never,
    );
    await service.recordTransactions([
      {
        itemId: 'i-1',
        locationId: 'bin-1',
        quantity,
        type,
        createdByUserId: 'u-1',
      },
    ]);
  };
}

function viaAtp(
  run: (service: AtpService, quantity: number) => Promise<void>,
): BookingPath {
  return async (unit, quantity) => {
    const prisma = {
      inventoryStock: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'st-1',
          location_id: 'bin-1',
          quantity_on_hand: new Prisma.Decimal(100),
          quantity_reserved: new Prisma.Decimal(0),
          catalog_item: { unit },
        }),
      },
      $executeRaw: vi.fn().mockResolvedValue(1),
    };
    const service = new AtpService(
      prisma as never,
      { getTenantId: vi.fn().mockResolvedValue('t-1') } as never,
      { getSiteId: vi.fn().mockResolvedValue('s-1') } as never,
    );
    await run(service, quantity);
  };
}

const PATHS: ReadonlyArray<[string, BookingPath]> = [
  ['inventory count entry', countEntry],
  ['purchase order line', purchaseOrderLine],
  ['purchase order line update', purchaseOrderLineUpdate],
  ['goods receipt', goodsReceipt],
  ['scanner putaway', viaLedger(TransactionType.TRANSFER_IN)],
  [
    'sales pick and invoice pick settlement',
    viaLedger(TransactionType.TRANSFER_IN),
  ],
  ['transfer ship and receive', viaLedger(TransactionType.TRANSFER_IN)],
  ['count posting and scanner count', viaLedger(TransactionType.ADJUSTMENT)],
  [
    'workshop consume and release',
    viaLedger(TransactionType.WORKSHOP_CONSUMPTION),
  ],
  ['mechanic handover', viaLedger(TransactionType.TRANSFER_OUT)],
  ['counter return before billing', viaLedger(TransactionType.SALE_ISSUE)],
  ['opening-stock import', viaLedger(TransactionType.INITIAL_BALANCE)],
  [
    'MCP reserve_part (ATP reserve)',
    viaAtp((service, quantity) =>
      service.reserveOnHand({ stockId: 'st-1', quantity }),
    ),
  ],
  [
    'sales deduction on invoice (ATP)',
    viaAtp((service, quantity) =>
      service.deductOnHandForSale({
        stockId: 'st-1',
        quantity,
        tenantId: 't-1',
        siteId: 's-1',
      }),
    ),
  ],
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
