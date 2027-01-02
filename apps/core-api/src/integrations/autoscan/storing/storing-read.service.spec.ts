import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  ScannerStoringReadService,
  summarize,
} from './storing-read.service.js';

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
      putawayLine: { findMany: vi.fn().mockResolvedValue(lines) },
      scannerWrite: { findMany: vi.fn().mockResolvedValue([]) },
      catalogItemDefaultLocation: {
        findMany: vi.fn().mockResolvedValue(
          lines.map((l) => ({
            catalog_item_id: l.catalog_item_id,
            warehouse_root_id: 'wh',
            location_id: 'r12',
          })),
        ),
      },
      storageLocation: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'wh', parent_id: null, code: 'WH', name: 'Warehouse' },
          { id: 'r12', parent_id: 'wh', code: 'R-12', name: 'Shelf 12' },
        ]),
      },
    };
    const service = new ScannerStoringReadService(
      prisma as never,
      {
        getTenantId: vi.fn().mockResolvedValue('t-1'),
      } as never,
    );

    const [order] = await service.containers(
      { siteId: 's-1', warehouseLocationId: 'wh', receivingBinId: 'we' },
      undefined,
    );

    expect(order.lines).toHaveLength(30);
    expect(order.lines.every((l) => l.defaultBin?.code === 'R-12')).toBe(true);
    expect(prisma.catalogItemDefaultLocation.findMany).toHaveBeenCalledTimes(1);
    // One for the request scope, one for the default bins.
    expect(prisma.storageLocation.findMany).toHaveBeenCalledTimes(2);
  });
});

describe('summarize (AUT-2439)', () => {
  const row = (
    order: string,
    at: string,
    received: number,
    stored: number,
    unit = 'pcs',
  ) => ({
    quantity_received: D(received),
    quantity_stored: D(stored),
    created_at: new Date(at),
    catalog_item: { unit },
    purchase_order_item: { purchase_order: { id: order, order_number: order } },
  });

  it('counts finished lines of an open order and uses the earliest site-local day', () => {
    const [one] = summarize(
      [
        row('PO-1', '2026-12-10T23:30:00Z', 2, 2),
        row('PO-1', '2026-12-11T09:00:00Z', 5, 1),
      ],
      'Europe/Vienna',
    );

    expect(one.stored?.toString()).toBe('3');
    expect(one.received?.toString()).toBe('7');
    expect(one.unit).toBe('pcs');
    // 23:30 UTC is already the next day in Vienna.
    expect(one.date).toBe('2026-12-11');
  });

  it('gives no quantities for mixed units and sorts the oldest first', () => {
    const [first, second] = summarize(
      [
        row('PO-2', '2026-12-11T09:00:00Z', 1, 0),
        row('PO-1', '2026-12-10T09:00:00Z', 1, 0, 'pcs'),
        row('PO-1', '2026-12-10T10:00:00Z', 1, 0, 'l'),
      ],
      'Europe/Vienna',
    );

    expect(first.number).toBe('PO-1');
    expect(first.stored).toBeNull();
    expect(first.received).toBeNull();
    expect(first.unit).toBe('');
    expect(second.number).toBe('PO-2');
  });
});
