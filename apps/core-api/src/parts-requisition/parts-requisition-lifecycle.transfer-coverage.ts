import { Prisma, StockTransferStatus } from '@prisma/client';
import type { AtpService } from '../inventory/atp.service.js';
import { NON_SELLABLE_LOCATION_TYPES } from '../inventory/non-sellable-location-types.js';
import { ZERO } from './parts-requisition-lifecycle.types.js';
import { unreceivedQty } from '../stock-transfer/stock-transfer-outstanding.js';

/** Requested up to shipped: the part is expected but not yet received. */
const OPEN_TRANSFER_STATUSES = [
  StockTransferStatus.REQUESTED,
  StockTransferStatus.APPROVED,
  StockTransferStatus.SHIPPED,
] as const;

export type OpenTransferStatus = (typeof OPEN_TRANSFER_STATUSES)[number];

export type OtherSiteCoverage = {
  siteId: string;
  siteName: string;
  freeQuantity: Prisma.Decimal;
};

export type OpenTransferCoverage = {
  transferId: string;
  transferNumber: string;
  fromSiteName: string;
  status: OpenTransferStatus;
  quantity: Prisma.Decimal;
};

export type TransferCoverage = {
  /** Free stock per catalog item at the other sites of the same legal entity. */
  otherSites: Map<string, OtherSiteCoverage[]>;
  /** Open transfers to the active site, keyed by `transferKey(order, item)`. */
  transfers: Map<string, OpenTransferCoverage[]>;
};

export type TransferCoverageClient = Pick<
  Prisma.TransactionClient,
  'site' | 'inventoryStock' | 'stockTransferLine'
>;

type TransferScope = {
  tenantId: string;
  siteId: string;
  itemIds: string[];
  workshopOrderIds: string[];
};

export function transferKey(workshopOrderId: string, itemId: string): string {
  return `${workshopOrderId}:${itemId}`;
}

async function loadOtherSiteStock(
  prisma: TransferCoverageClient,
  atpService: AtpService,
  scope: TransferScope,
): Promise<TransferCoverage['otherSites']> {
  const result: TransferCoverage['otherSites'] = new Map();
  const sites = await prisma.site.findMany({
    where: {
      tenant_id: scope.tenantId,
      is_active: true,
      id: { not: scope.siteId },
      // Stock transfers cannot cross legal entities.
      legal_entity: {
        sites: { some: { tenant_id: scope.tenantId, id: scope.siteId } },
      },
    },
    select: { id: true, name: true },
    orderBy: { code: 'asc' },
  });
  if (sites.length === 0) return result;

  const stocks = await prisma.inventoryStock.findMany({
    where: {
      tenant_id: scope.tenantId,
      site_id: { in: sites.map((site) => site.id) },
      catalog_item_id: { in: scope.itemIds },
      location: {
        type: { notIn: [...NON_SELLABLE_LOCATION_TYPES] },
      },
    },
    select: {
      id: true,
      site_id: true,
      catalog_item_id: true,
      location_id: true,
      quantity_on_hand: true,
      quantity_reserved: true,
    },
  });

  for (const itemId of scope.itemIds) {
    const entries = sites.flatMap((site) => {
      const { quantityAvailable } = atpService.sumAtp(
        stocks
          .filter(
            (stock) =>
              stock.site_id === site.id && stock.catalog_item_id === itemId,
          )
          .map((stock) => ({
            id: stock.id,
            locationId: stock.location_id,
            quantity_on_hand: stock.quantity_on_hand,
            quantity_reserved: stock.quantity_reserved,
          })),
        { operation: 'parts_shortage_other_sites', tenantId: scope.tenantId },
      );
      return quantityAvailable.gt(ZERO)
        ? [
            {
              siteId: site.id,
              siteName: site.name,
              freeQuantity: quantityAvailable,
            },
          ]
        : [];
    });
    if (entries.length > 0) result.set(itemId, entries);
  }
  return result;
}

type OpenTransferLine = {
  requested_qty: Prisma.Decimal;
  approved_qty: Prisma.Decimal;
  shipped_qty: Prisma.Decimal;
  received_qty: Prisma.Decimal;
  returned_qty: Prisma.Decimal;
  returning_qty: Prisma.Decimal;
  missing_qty: Prisma.Decimal;
  lost_qty: Prisma.Decimal;
};

/** What is still expected from one transfer line in its current step. */
function expectedQuantity(
  status: OpenTransferStatus,
  line: OpenTransferLine,
): Prisma.Decimal {
  if (status === StockTransferStatus.REQUESTED) return line.requested_qty;
  if (status === StockTransferStatus.APPROVED) return line.approved_qty;
  // Goods on the way back (AUT-3543), missing or written off (AUT-3542) are no longer expected here.
  return unreceivedQty(line);
}

function addTransfer(
  result: TransferCoverage['transfers'],
  key: string,
  source: OpenTransferCoverage,
): void {
  const entries = result.get(key) ?? [];
  const same = entries.find((entry) => entry.transferId === source.transferId);
  if (same) same.quantity = same.quantity.add(source.quantity);
  else entries.push(source);
  result.set(key, entries);
}

export async function loadOpenTransfers(
  prisma: Pick<TransferCoverageClient, 'stockTransferLine'>,
  scope: TransferScope,
): Promise<TransferCoverage['transfers']> {
  const result: TransferCoverage['transfers'] = new Map();
  const lines = await prisma.stockTransferLine.findMany({
    where: {
      tenant_id: scope.tenantId,
      catalog_item_id: { in: scope.itemIds },
      transfer: {
        tenant_id: scope.tenantId,
        to_site_id: scope.siteId,
        workshop_order_id: { in: scope.workshopOrderIds },
        status: { in: [...OPEN_TRANSFER_STATUSES] },
      },
    },
    select: {
      catalog_item_id: true,
      requested_qty: true,
      approved_qty: true,
      shipped_qty: true,
      received_qty: true,
      returned_qty: true,
      returning_qty: true,
      missing_qty: true,
      lost_qty: true,
      transfer: {
        select: {
          id: true,
          transfer_number: true,
          status: true,
          workshop_order_id: true,
          from_site: { select: { name: true } },
        },
      },
    },
    orderBy: [{ transfer: { transfer_number: 'asc' } }, { id: 'asc' }],
  });
  for (const line of lines) {
    const { transfer } = line;
    const status = transfer.status as OpenTransferStatus;
    const quantity = expectedQuantity(status, line);
    if (!transfer.workshop_order_id || quantity.lte(ZERO)) continue;
    addTransfer(
      result,
      transferKey(transfer.workshop_order_id, line.catalog_item_id),
      {
        transferId: transfer.id,
        transferNumber: transfer.transfer_number,
        fromSiteName: transfer.from_site.name,
        status,
        quantity,
      },
    );
  }
  return result;
}

/**
 * Where the shortage parts can come from without a new purchase: free stock of the other sites of the
 * same legal entity and open stock transfers of the workshop orders. Tenant-scoped, display only.
 */
export async function loadTransferCoverage(
  prisma: TransferCoverageClient,
  atpService: AtpService,
  scope: TransferScope,
): Promise<TransferCoverage> {
  if (scope.itemIds.length === 0) {
    return { otherSites: new Map(), transfers: new Map() };
  }
  return {
    otherSites: await loadOtherSiteStock(prisma, atpService, scope),
    transfers: await loadOpenTransfers(prisma, scope),
  };
}
