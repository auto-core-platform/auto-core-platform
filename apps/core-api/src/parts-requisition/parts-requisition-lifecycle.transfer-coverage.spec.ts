import { describe, expect, it, jest } from '@jest/globals';
import { Prisma, StockTransferStatus } from '@prisma/client';
import { AtpService } from '../inventory/atp.service.js';
import {
  loadTransferCoverage,
  transferKey,
  type TransferCoverageClient,
} from './parts-requisition-lifecycle.transfer-coverage.js';

const scope = {
  tenantId: 'tenant-1',
  siteId: 'site-grz',
  itemIds: ['item-1'],
  workshopOrderIds: ['wo-1'],
};
const qty = (value: number) => new Prisma.Decimal(value);

function transferLine(
  id: string,
  status: StockTransferStatus,
  quantities: Partial<
    Record<
      | 'requested'
      | 'approved'
      | 'shipped'
      | 'received'
      | 'returned'
      | 'returning',
      number
    >
  >,
) {
  return {
    catalog_item_id: 'item-1',
    requested_qty: qty(quantities.requested ?? 0),
    approved_qty: qty(quantities.approved ?? 0),
    shipped_qty: qty(quantities.shipped ?? 0),
    received_qty: qty(quantities.received ?? 0),
    returned_qty: qty(quantities.returned ?? 0),
    returning_qty: qty(quantities.returning ?? 0),
    missing_qty: qty(0),
    lost_qty: qty(0),
    transfer: {
      id,
      transfer_number: id.toUpperCase(),
      status,
      workshop_order_id: 'wo-1',
      from_site: { name: 'Wien' },
    },
  };
}

function client(
  sites: unknown[],
  stocks: unknown[],
  lines: unknown[],
): TransferCoverageClient {
  return {
    site: { findMany: jest.fn(() => Promise.resolve(sites)) },
    inventoryStock: { findMany: jest.fn(() => Promise.resolve(stocks)) },
    stockTransferLine: { findMany: jest.fn(() => Promise.resolve(lines)) },
  } as unknown as TransferCoverageClient;
}

const load = (prisma: TransferCoverageClient, itemIds = scope.itemIds) =>
  loadTransferCoverage(
    prisma,
    new AtpService({} as never, {} as never, {} as never),
    { ...scope, itemIds },
  );

describe('loadTransferCoverage (AUT-3545)', () => {
  it('sums free stock per other site and drops sites without free stock', async () => {
    const stock = (site: string, onHand: number, reserved: number) => ({
      id: `${site}-${onHand}`,
      site_id: site,
      catalog_item_id: 'item-1',
      location_id: `bin-${onHand}`,
      quantity_on_hand: qty(onHand),
      quantity_reserved: qty(reserved),
    });
    const prisma = client(
      [
        { id: 'site-vie', name: 'Wien' },
        { id: 'site-lnz', name: 'Linz' },
      ],
      [
        stock('site-vie', 4, 1),
        stock('site-vie', 2, 0),
        stock('site-lnz', 1, 1),
      ],
      [],
    );

    const { otherSites } = await load(prisma);

    expect(
      otherSites
        .get('item-1')
        ?.map((entry) => [entry.siteName, entry.freeQuantity.toString()]),
    ).toEqual([['Wien', '5']]);
  });

  it('counts each open transfer with the quantity of its step', async () => {
    const prisma = client(
      [],
      [],
      [
        transferLine('tr-1', StockTransferStatus.REQUESTED, { requested: 2 }),
        transferLine('tr-2', StockTransferStatus.APPROVED, {
          requested: 3,
          approved: 1,
        }),
        transferLine('tr-3', StockTransferStatus.SHIPPED, {
          shipped: 5,
          received: 1,
          returned: 1,
        }),
        transferLine('tr-4', StockTransferStatus.SHIPPED, {
          shipped: 1,
          received: 1,
        }),
      ],
    );

    const { transfers } = await load(prisma);

    expect(
      transfers
        .get(transferKey('wo-1', 'item-1'))
        ?.map((entry) => [entry.transferNumber, entry.quantity.toString()]),
    ).toEqual([
      ['TR-1', '2'],
      ['TR-2', '1'],
      ['TR-3', '3'],
    ]);
  });

  it('scopes every query to the tenant, the legal entity and the active site', async () => {
    const prisma = client([{ id: 'site-vie', name: 'Wien' }], [], []);

    await load(prisma);

    expect(prisma.site.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          is_active: true,
          id: { not: 'site-grz' },
          legal_entity: {
            sites: { some: { tenant_id: 'tenant-1', id: 'site-grz' } },
          },
        },
      }),
    );
    expect(prisma.inventoryStock.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          site_id: { in: ['site-vie'] },
        }),
      }),
    );
    expect(prisma.stockTransferLine.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          transfer: expect.objectContaining({
            tenant_id: 'tenant-1',
            to_site_id: 'site-grz',
            workshop_order_id: { in: ['wo-1'] },
          }),
        }),
      }),
    );
  });

  it('queries nothing when no line has a catalog item', async () => {
    const prisma = client([], [], []);

    const coverage = await load(prisma, []);

    expect(coverage.otherSites.size + coverage.transfers.size).toBe(0);
    expect(prisma.site.findMany).not.toHaveBeenCalled();
    expect(prisma.stockTransferLine.findMany).not.toHaveBeenCalled();
  });
});
