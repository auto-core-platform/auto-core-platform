import { Prisma } from '@prisma/client';
import { ScannerStoringReadService } from './storing-read.service.js';

const D = (value: number) => new Prisma.Decimal(value);

const line = (n: number) => ({
  id: `line-${n}`,
  quantity_received: D(4),
  quantity_stored: D(0),
  catalog_item_id: `item-${n}`,
  purchase_order_item: {
    purchase_order: {
      id: 'po-1',
      order_number: 'PO-1',
      createdAt: new Date('2026-01-01T00:00:00Z'),
      vendor: { name: 'Vendor' },
    },
  },
  catalog_item: {
    sku: `SKU-${n}`,
    name: `Part ${n}`,
    unit: 'pcs',
    ean: null,
    external_article_id: null,
    oem_numbers: [],
  },
});

describe('ScannerStoringReadService', () => {
  it('reads the default bins of many articles with a fixed number of queries', async () => {
    const lines = Array.from({ length: 30 }, (_, i) => line(i));
    const prisma = {
      putawayLine: { findMany: jest.fn().mockResolvedValue(lines) },
      scannerWrite: { findMany: jest.fn().mockResolvedValue([]) },
      catalogItemDefaultLocation: {
        findMany: jest.fn().mockResolvedValue(
          lines.map((l) => ({
            catalog_item_id: l.catalog_item_id,
            warehouse_root_id: 'wh',
            location_id: 'r12',
          })),
        ),
      },
      storageLocation: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'wh', parent_id: null, code: 'WH', name: 'Warehouse' },
          { id: 'r12', parent_id: 'wh', code: 'R-12', name: 'Shelf 12' },
        ]),
      },
    };
    const service = new ScannerStoringReadService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue('t-1'),
      } as never,
    );

    const [order] = await service.containers(
      { siteId: 's-1', warehouseLocationId: 'wh', receivingBinId: 'we' },
      undefined,
    );

    expect(order.lines).toHaveLength(30);
    expect(order.lines.every((l) => l.defaultBin?.code === 'R-12')).toBe(true);
    expect(prisma.catalogItemDefaultLocation.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.storageLocation.findMany).toHaveBeenCalledTimes(1);
  });
});
