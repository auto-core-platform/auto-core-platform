import { describe, expect, it } from 'vitest';
import { Prisma, StockTransferStatus } from '@prisma/client';
import { TRANSFER_INCLUDE } from './stock-transfer-include.js';
import {
  serializeStockTransfer,
  type StockTransferWithSitesAndLines,
} from './stock-transfer-serializer.js';

function buildTransfer(
  catalogItem: { sku: string; name: string; unit?: string } | undefined,
): StockTransferWithSitesAndLines {
  return {
    id: 'transfer-1',
    transfer_number: 'TR-2026-0003',
    from_site_id: 'site-from',
    to_site_id: 'site-to',
    status: StockTransferStatus.REQUESTED,
    version: 1,
    requested_by_user_id: 'user-1',
    approved_by_user_id: null,
    shipped_by_user_id: null,
    received_by_user_id: null,
    reject_reason: null,
    cancel_reason: null,
    return_reason: null,
    note: null,
    needed_by: null,
    workshop_order_id: null,
    workshop_order: null,
    createdAt: new Date('2026-09-17T10:00:00.000Z'),
    updatedAt: new Date('2026-09-17T10:00:00.000Z'),
    from_site: { name: 'Wien' },
    to_site: { name: 'Graz' },
    lines: [
      {
        id: 'line-1',
        catalog_item_id: 'item-1',
        ...(catalogItem ? { catalog_item: catalogItem } : {}),
        source_location_id: null,
        dest_location_id: null,
        requested_qty: new Prisma.Decimal('2'),
        approved_qty: new Prisma.Decimal('0'),
        shipped_qty: new Prisma.Decimal('0'),
        received_qty: new Prisma.Decimal('0'),
        returned_qty: new Prisma.Decimal('0'),
        missing_qty: new Prisma.Decimal('0'),
        lost_qty: new Prisma.Decimal('0'),
        returning_qty: new Prisma.Decimal('0'),
        blocked_qty: new Prisma.Decimal('0'),
        wrong_item_note: null,
      },
    ],
  };
}

describe('serializeStockTransfer part labels (AUT-1679)', () => {
  it('serializes sku and name of the line catalog item', () => {
    const result = serializeStockTransfer(
      buildTransfer({ sku: 'OF-1043-VOL', name: 'Oil Filter' }),
      { includeSourceBin: true },
    );

    expect(result.lines[0]).toMatchObject({
      catalogItemId: 'item-1',
      sku: 'OF-1043-VOL',
      name: 'Oil Filter',
    });
  });

  it('AUT-3541: serializes the unit of the part, null when it is not loaded', () => {
    const options = { includeSourceBin: true };
    const withUnit = serializeStockTransfer(
      buildTransfer({ sku: 'OL-1', name: 'Oil', unit: 'l' }),
      options,
    );

    expect(withUnit.lines[0].unit).toBe('l');
    expect(
      serializeStockTransfer(buildTransfer(undefined), options).lines[0].unit,
    ).toBeNull();
  });

  it('falls back to null when the catalog item is not loaded', () => {
    const result = serializeStockTransfer(buildTransfer(undefined), {
      includeSourceBin: false,
    });

    expect(result.lines[0]).toMatchObject({ sku: null, name: null });
  });

  it('loads the labels with the transfer query (one join, no per-line reads)', () => {
    expect(TRANSFER_INCLUDE.lines.include).toEqual({
      catalog_item: { select: { sku: true, name: true, unit: true } },
    });
  });
});

describe('serializeStockTransfer requestedByMe (AUT-1678)', () => {
  const transfer = buildTransfer(undefined);

  it('is true when the viewer is the requester (DB user id)', () => {
    const result = serializeStockTransfer(transfer, {
      includeSourceBin: false,
      viewerUserId: transfer.requested_by_user_id,
    });
    expect(result.requestedByMe).toBe(true);
  });

  it('is false for another viewer and when no viewer is given', () => {
    expect(
      serializeStockTransfer(transfer, {
        includeSourceBin: false,
        viewerUserId: 'someone-else',
      }).requestedByMe,
    ).toBe(false);
    expect(
      serializeStockTransfer(transfer, { includeSourceBin: false })
        .requestedByMe,
    ).toBe(false);
  });
});
