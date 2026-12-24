import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  LocationType,
  Prisma,
  StockAdjustmentReason,
  StockAdjustmentValueSource,
  TransactionType,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import {
  CountUnitCost,
  InventoryCountCostService,
} from '../inventory-count/inventory-count-cost.service.js';
import {
  LedgerService,
  RecordTransactionParams,
} from '../inventory/ledger.service.js';
import { transferError } from './stock-transfer-errors.js';
import { buildTransferLedgerPair } from './stock-transfer-ledger.helpers.js';
import { TRANSFER_ENABLED_LOCATION_TYPES } from './stock-transfer.constants.js';
import { StockTransferWithSitesAndLines } from './stock-transfer-serializer.js';

interface SettledTransferLine {
  id: string;
  catalog_item_id: string;
  source_location_id: string | null;
}

function shipCostKey(line: SettledTransferLine): string {
  return `${line.catalog_item_id}:${line.source_location_id}`;
}

@Injectable()
export class StockTransferLedgerPostingService {
  constructor(
    @Inject(LedgerService) private readonly ledgerService: LedgerService,
    @Inject(InventoryCountCostService)
    private readonly costs: InventoryCountCostService,
  ) {}

  async writeShipLedgerPairs(
    tx: Prisma.TransactionClient,
    tenantId: string,
    {
      transfer,
      movements,
    }: {
      transfer: StockTransferWithSitesAndLines;
      /** One entry per line and source bin (AUT-3547: a line may use several). */
      movements: Array<{
        lineId: string;
        locationId: string;
        quantity: { toString(): string };
      }>;
    },
  ): Promise<void> {
    if (movements.length === 0) {
      return;
    }
    const transitLocation = await this.getFromSiteTransitLocation(
      tx,
      tenantId,
      transfer.from_site_id,
    );

    const linesById = new Map(transfer.lines.map((line) => [line.id, line]));
    const itemIds = [
      ...new Set(
        movements.map(({ lineId }) => linesById.get(lineId)!.catalog_item_id),
      ),
    ];
    const catalogItems = await tx.catalogItem.findMany({
      where: { tenant_id: tenantId, id: { in: itemIds } },
      select: { id: true, cost_price: true },
    });
    if (catalogItems.length !== itemIds.length) {
      throw new NotFoundException('Catalog item not found in this tenant.');
    }
    const costsByItem = new Map(
      catalogItems.map((item) => [
        item.id,
        item.cost_price?.toString() ?? null,
      ]),
    );
    const transactions: RecordTransactionParams[] = [];
    for (const { lineId, locationId, quantity } of movements) {
      const line = linesById.get(lineId)!;
      transactions.push(
        ...buildTransferLedgerPair({
          itemId: line.catalog_item_id,
          outLocationId: locationId,
          inLocationId: transitLocation.id,
          quantity: quantity.toString(),
          transferId: transfer.id,
          movementGroupId: randomUUID(),
          costBasis: costsByItem.get(line.catalog_item_id) ?? null,
        }),
      );
    }
    await this.ledgerService.recordTransactions(transactions, tx, {
      allowedLocationTypes: TRANSFER_ENABLED_LOCATION_TYPES,
    });
  }

  async writeSettlementLedgerPairs(
    tx: Prisma.TransactionClient,
    tenantId: string,
    {
      transfer,
      movements,
    }: {
      transfer: { id: string; from_site_id: string; to_site_id: string };
      movements: Array<{
        line: SettledTransferLine;
        quantity: number;
        inLocationId: string;
      }>;
    },
  ): Promise<void> {
    if (movements.length === 0) {
      return;
    }
    const transitLocation = await this.getFromSiteTransitLocation(
      tx,
      tenantId,
      transfer.from_site_id,
    );

    const costsBySource = await this.loadShipCosts(
      tx,
      tenantId,
      transfer,
      movements.map((movement) => movement.line),
    );
    const transactions: RecordTransactionParams[] = [];
    for (const movement of movements) {
      const costBasis = costsBySource.get(shipCostKey(movement.line)) ?? null;
      transactions.push(
        ...buildTransferLedgerPair({
          itemId: movement.line.catalog_item_id,
          outLocationId: transitLocation.id,
          inLocationId: movement.inLocationId,
          quantity: String(movement.quantity),
          transferId: transfer.id,
          movementGroupId: randomUUID(),
          costBasis,
        }),
      );
    }
    await this.ledgerService.recordTransactions(transactions, tx, {
      allowedLocationTypes: TRANSFER_ENABLED_LOCATION_TYPES,
      authorizedSiteIds: [transfer.from_site_id, transfer.to_site_id],
    });
  }

  /**
   * The system location for held goods of a site (AUT-3543), created on first use.
   * Callers hold the site locks, so two acceptances cannot create it twice.
   */
  async ensureBlockedLocation(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
  ): Promise<{ id: string }> {
    const where = {
      tenant_id: tenantId,
      site_id: siteId,
      type: LocationType.blocked,
      is_system: true,
      deletedAt: null,
    };
    const existing = await tx.storageLocation.findFirst({
      where,
      select: { id: true },
    });
    return (
      existing ??
      tx.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          code: 'SYS-BLOCKED',
          name: 'Sperrlager',
          type: LocationType.blocked,
          is_system: true,
        },
        select: { id: true },
      })
    );
  }

  /**
   * AUT-3542: books lost goods out of the in-transit location as a stock
   * correction (reason SHRINKAGE) that carries value, text and the transfer.
   */
  async writeLossAdjustments(
    tx: Prisma.TransactionClient,
    tenantId: string,
    {
      transfer,
      note,
      losses,
    }: {
      transfer: { id: string; from_site_id: string };
      note: string;
      losses: Array<{ line: SettledTransferLine; quantity: number }>;
    },
  ): Promise<void> {
    const transitLocation = await this.getFromSiteTransitLocation(
      tx,
      tenantId,
      transfer.from_site_id,
    );
    const shipCosts = await this.loadShipCosts(
      tx,
      tenantId,
      transfer,
      losses.map((loss) => loss.line),
    );
    // Same order as a manual correction (average, last purchase price), for all parts at once.
    const unitCosts = await this.costs.resolve(
      tx,
      tenantId,
      transfer.from_site_id,
      losses.map((loss) => loss.line.catalog_item_id),
    );
    const transactions: RecordTransactionParams[] = [];
    for (const { line, quantity } of losses) {
      const value =
        this.automaticLossValue(unitCosts.get(line.catalog_item_id)) ??
        this.shippedLossValue(shipCosts.get(shipCostKey(line)) ?? null);
      if (!value) {
        throw await this.lossValueMissing(tx, tenantId, line);
      }
      transactions.push({
        itemId: line.catalog_item_id,
        locationId: transitLocation.id,
        quantity: -quantity,
        type: TransactionType.ADJUSTMENT,
        referenceId: transfer.id,
        stockTransferId: transfer.id,
        reason: StockAdjustmentReason.SHRINKAGE,
        note,
        ...value,
      });
    }
    await this.ledgerService.recordTransactions(transactions, tx, {
      allowedLocationTypes: TRANSFER_ENABLED_LOCATION_TYPES,
      authorizedSiteIds: [transfer.from_site_id],
    });
  }

  private automaticLossValue(cost: CountUnitCost | undefined) {
    return cost
      ? { costBasis: cost.unitCost, valueSource: cost.valueSource }
      : null;
  }

  /** Without average and purchase price the loss is valued at the cost it was shipped at. */
  private shippedLossValue(shipCost: string | null) {
    return shipCost === null
      ? null
      : {
          costBasis: Number(shipCost),
          valueSource: StockAdjustmentValueSource.MANUAL,
          overrideReason: 'Stock transfer shipping cost',
        };
  }

  private async lossValueMissing(
    tx: Prisma.TransactionClient,
    tenantId: string,
    line: SettledTransferLine,
  ) {
    const item = await tx.catalogItem.findFirst({
      where: { tenant_id: tenantId, id: line.catalog_item_id },
      select: { sku: true },
    });
    return transferError(
      'STOCK_TRANSFER_LOSS_VALUE_MISSING',
      'The lost part has no purchase price; set one on the part first.',
      { lineId: line.id, sku: item?.sku ?? '' },
    );
  }

  /** Unit cost each source bin was shipped at, keyed by `shipCostKey`. */
  private async loadShipCosts(
    tx: Prisma.TransactionClient,
    tenantId: string,
    transfer: { id: string; from_site_id: string },
    lines: SettledTransferLine[],
  ): Promise<Map<string, string | null>> {
    const shipMovements = await tx.inventoryTransaction.findMany({
      where: {
        tenant_id: tenantId,
        site_id: transfer.from_site_id,
        stock_transfer_id: transfer.id,
        type: 'TRANSFER_OUT',
        OR: lines.flatMap((line) =>
          line.source_location_id
            ? [
                {
                  item_id: line.catalog_item_id,
                  location_id: line.source_location_id,
                },
              ]
            : [],
        ),
      },
      orderBy: { seq: 'asc' },
      select: { item_id: true, location_id: true, cost_basis: true },
    });
    const costs = new Map<string, string | null>();
    for (const movement of shipMovements) {
      const key = `${movement.item_id}:${movement.location_id}`;
      if (!costs.has(key)) {
        costs.set(key, movement.cost_basis?.toString() ?? null);
      }
    }
    return costs;
  }

  async getFromSiteTransitLocation(
    tx: Prisma.TransactionClient,
    tenantId: string,
    fromSiteId: string,
  ): Promise<{ id: string }> {
    const transit = await tx.storageLocation.findFirst({
      where: {
        tenant_id: tenantId,
        site_id: fromSiteId,
        type: LocationType.in_transit,
        is_system: true,
        deletedAt: null,
      },
      select: { id: true },
    });
    if (!transit) {
      throw transferError(
        'STOCK_TRANSFER_NO_TRANSIT_LOCATION',
        `The from-site ${fromSiteId} has no system in_transit location.`,
      );
    }
    return transit;
  }
}
