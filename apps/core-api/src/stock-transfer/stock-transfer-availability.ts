import { LocationType, Prisma, StockTransferStatus } from '@prisma/client';
import type {
  SerializedStockTransfer,
  SerializedTransferLine,
} from './stock-transfer-serializer.js';

import Decimal = Prisma.Decimal;

/** Statuses in which the source site still decides how much to hand out. */
const AVAILABILITY_STATUSES: StockTransferStatus[] = [
  StockTransferStatus.REQUESTED,
  StockTransferStatus.APPROVED,
];

type AvailabilityClient = Pick<
  Prisma.TransactionClient,
  'inventoryStock' | 'stockTransferReservation'
>;

/**
 * AUT-1671: shows the approver what the source site can actually hand out
 * (on hand minus reserved, per bin and in total) while a transfer is still
 * REQUESTED or APPROVED. Scoped by tenant and source site; callers without
 * from-site access never get it (same rule as the source bins).
 */
export async function attachLineAvailability(
  client: AvailabilityClient,
  tenantId: string,
  transfer: SerializedStockTransfer,
  includeSourceBin: boolean,
): Promise<void> {
  if (!includeSourceBin || !AVAILABILITY_STATUSES.includes(transfer.status)) {
    return;
  }
  const itemIds = [
    ...new Set(transfer.lines.map((line) => line.catalogItemId)),
  ];
  if (itemIds.length === 0) {
    return;
  }

  const byItem = await loadBinAvailability(
    client,
    tenantId,
    transfer.fromSiteId,
    itemIds,
    transfer.id,
  );

  for (const line of transfer.lines) {
    const bins = byItem.get(line.catalogItemId) ?? [];
    line.availableByBin = bins;
    line.availableQty = bins
      .reduce((sum, bin) => sum.add(bin.qty), new Decimal(0))
      .toString();
  }
}

/**
 * Available quantity (on hand minus reserved) per item in the active bins of one
 * site. What `ownTransferId` holds itself stays available to it (AUT-3548).
 */
export async function loadBinAvailability(
  client: AvailabilityClient,
  tenantId: string,
  siteId: string,
  itemIds: string[],
  ownTransferId: string,
): Promise<Map<string, NonNullable<SerializedTransferLine['availableByBin']>>> {
  const own = await client.stockTransferReservation.findMany({
    where: {
      tenant_id: tenantId,
      transfer_id: ownTransferId,
      released_at: null,
    },
    select: { catalog_item_id: true, location_id: true, quantity: true },
  });
  const ownByBin = new Map(
    own.map((row) => [
      `${row.catalog_item_id}:${row.location_id}`,
      row.quantity,
    ]),
  );
  const stocks = await client.inventoryStock.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      catalog_item_id: { in: itemIds },
      // Shipping only accepts active bins (assertSourceBinsValid); transit and tote stock cannot be shipped.
      location: { type: LocationType.bin, deletedAt: null },
    },
    select: {
      catalog_item_id: true,
      location_id: true,
      quantity_on_hand: true,
      quantity_reserved: true,
      location: { select: { code: true, name: true } },
    },
    orderBy: { location_id: 'asc' },
  });

  const byItem = new Map<
    string,
    NonNullable<SerializedTransferLine['availableByBin']>
  >();
  for (const stock of stocks) {
    const available = new Decimal(stock.quantity_on_hand).minus(
      new Decimal(stock.quantity_reserved).minus(
        ownByBin.get(`${stock.catalog_item_id}:${stock.location_id}`) ?? 0,
      ),
    );
    if (available.lte(0)) {
      continue;
    }
    const bins = byItem.get(stock.catalog_item_id) ?? [];
    bins.push({
      locationId: stock.location_id,
      code: stock.location.code,
      name: stock.location.name,
      qty: available.toString(),
    });
    byItem.set(stock.catalog_item_id, bins);
  }
  return byItem;
}
