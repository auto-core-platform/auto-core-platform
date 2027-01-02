import { describe, expect, it, vi } from 'vitest';
import { Prisma, StockTransferStatus } from '@prisma/client';
import { attachLineAvailability } from './stock-transfer-availability.js';
import type { SerializedStockTransfer } from './stock-transfer-serializer.js';

function serialized(
  status: StockTransferStatus = StockTransferStatus.REQUESTED,
): SerializedStockTransfer {
  return {
    id: 't-1',
    fromSiteId: 'site-from',
    status,
    lines: [
      {
        id: 'l-1',
        catalogItemId: 'item-1',
        availableQty: null,
        availableByBin: null,
      },
      {
        id: 'l-2',
        catalogItemId: 'item-2',
        availableQty: null,
        availableByBin: null,
      },
    ],
  } as unknown as SerializedStockTransfer;
}

function clientWith(rows: unknown[], own: unknown[] = []) {
  const findMany = vi.fn().mockResolvedValue(rows);
  const reservations = vi.fn().mockResolvedValue(own);
  return {
    client: {
      inventoryStock: { findMany },
      stockTransferReservation: { findMany: reservations },
    } as never,
    findMany,
    reservations,
  };
}

const row = (item: string, loc: string, onHand: string, reserved: string) => ({
  catalog_item_id: item,
  location_id: loc,
  quantity_on_hand: new Prisma.Decimal(onHand),
  quantity_reserved: new Prisma.Decimal(reserved),
  location: { code: `BIN-${loc}`, name: `Bin ${loc}` },
});

describe('attachLineAvailability (AUT-1671)', () => {
  it('sums on-hand minus reserved per bin and scopes by tenant and source site', async () => {
    const { client, findMany } = clientWith([
      row('item-1', 'a', '4', '1'),
      row('item-1', 'b', '2', '0'),
      row('item-1', 'c', '1', '1'),
    ]);
    const transfer = serialized();

    await attachLineAvailability(client, 'tenant-1', transfer, true);

    expect(findMany.mock.calls[0][0].where).toEqual({
      tenant_id: 'tenant-1',
      site_id: 'site-from',
      catalog_item_id: { in: ['item-1', 'item-2'] },
      location: { type: 'bin', deletedAt: null },
    });
    expect(transfer.lines[0].availableQty).toBe('5');
    expect(transfer.lines[0].availableByBin).toEqual([
      { locationId: 'a', code: 'BIN-a', name: 'Bin a', qty: '3' },
      { locationId: 'b', code: 'BIN-b', name: 'Bin b', qty: '2' },
    ]);
    expect(transfer.lines[1].availableQty).toBe('0');
    expect(transfer.lines[1].availableByBin).toEqual([]);
  });

  it('keeps what the transfer reserved itself available to it (AUT-3548)', async () => {
    const { client, reservations } = clientWith(
      [row('item-1', 'a', '1', '1')],
      [
        {
          catalog_item_id: 'item-1',
          location_id: 'a',
          quantity: new Prisma.Decimal('1'),
        },
      ],
    );
    const transfer = serialized(StockTransferStatus.APPROVED);

    await attachLineAvailability(client, 'tenant-1', transfer, true);

    expect(reservations.mock.calls[0][0].where).toEqual({
      tenant_id: 'tenant-1',
      transfer_id: 't-1',
      released_at: null,
    });
    expect(transfer.lines[0].availableQty).toBe('1');
  });

  it('skips callers without source-site access', async () => {
    const { client, findMany } = clientWith([]);
    const transfer = serialized();
    await attachLineAvailability(client, 'tenant-1', transfer, false);
    expect(findMany).not.toHaveBeenCalled();
    expect(transfer.lines[0].availableQty).toBeNull();
  });

  it('skips transfers that are past the approval stage', async () => {
    const { client, findMany } = clientWith([]);
    const transfer = serialized(StockTransferStatus.SHIPPED);
    await attachLineAvailability(client, 'tenant-1', transfer, true);
    expect(findMany).not.toHaveBeenCalled();
    expect(transfer.lines[0].availableQty).toBeNull();
  });
});
