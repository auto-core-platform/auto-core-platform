import {
  classifyLedgerReference,
  type LedgerReferenceRow,
} from './ledger-reference.js';
import { Injectable, BadRequestException, Inject } from '@nestjs/common';
import { locationInactive } from './location-hierarchy.helpers.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  TransactionType,
  LocationType,
  Prisma,
  StockAdjustmentReason,
  StockAdjustmentValueSource,
} from '@prisma/client';
import { resolveActorLabel } from '../common/utils/actor-label.js';
import { chunkArray } from '../common/utils/promise.util.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { InventoryValuationService } from './inventory-valuation.service.js';
import { computeExtendedValue } from './inventory-valuation.math.js';
import {
  LIST_CURSOR_ENDPOINT,
  fetchKeysetListPage,
  type CursorSortConfig,
} from '../common/list-cursor/index.js';

import { computeBalanceAfter } from './ledger-balance.js';
import { assertResultingStockWithinColumnLimit } from './stock-quantity-limit.js';
import { assertStockQuantityValid } from './stock-quantity-unit.js';

import Decimal = Prisma.Decimal;

const historySelect = (tenantId: string) =>
  ({
    id: true,
    seq: true,
    quantity: true,
    type: true,
    reference_id: true,
    cost_basis: true,
    reason: true,
    note: true,
    value_source: true,
    override_reason: true,
    created_by_user_id: true,
    created_by: {
      select: {
        firstName: true,
        lastName: true,
        employees: {
          where: { tenant_id: tenantId },
          select: { tenant_id: true, name: true },
        },
      },
    },
    location_id: true,
    reversal_of_transaction_id: true,
    movement_group_id: true,
    stock_transfer: { select: { id: true, transfer_number: true } },
    parts_reservation: {
      select: {
        workshop_task_line_item: {
          select: {
            workshop_task: {
              select: {
                workshop_order: { select: { id: true, order_number: true } },
              },
            },
          },
        },
      },
    },
    reversed_by: {
      select: { id: true },
    },
    posting_date: true,
    createdAt: true,
    item: {
      select: {
        sku: true,
        name: true,
        unit: true,
      },
    },
    location: {
      select: {
        name: true,
        code: true,
      },
    },
  }) satisfies Prisma.InventoryTransactionSelect;

const HISTORY_SORT: CursorSortConfig = {
  prismaField: 'createdAt',
  valueKind: 'date',
  nullable: false,
  secondary: { prismaField: 'seq', valueKind: 'number', nullable: false },
};

type HistoryRow = Prisma.InventoryTransactionGetPayload<{
  select: ReturnType<typeof historySelect>;
}>;

function extendedValueOf(row: HistoryRow): string | null {
  if (row.cost_basis === null || row.cost_basis === undefined) return null;
  return computeExtendedValue(row.quantity, row.cost_basis).toString();
}

const orNull = <T>(value: T | null | undefined): T | null => value ?? null;

function referenceInputOf(row: HistoryRow): LedgerReferenceRow {
  return {
    type: row.type,
    reference_id: row.reference_id,
    movement_group_id: row.movement_group_id,
    stock_transfer: row.stock_transfer,
    workOrder:
      row.parts_reservation?.workshop_task_line_item.workshop_task
        .workshop_order ?? null,
  };
}

function mapHistoryRow(row: HistoryRow, tenantId: string) {
  return {
    reference_input: referenceInputOf(row),
    id: row.id,
    seq: row.seq,
    location_id: row.location_id,
    quantity: row.quantity,
    type: row.type,
    reference_id: row.reference_id,
    cost_basis: row.cost_basis,
    extended_value: extendedValueOf(row),
    reason: orNull(row.reason),
    note: orNull(row.note),
    value_source: orNull(row.value_source),
    override_reason: orNull(row.override_reason),
    created_by_user_id: orNull(row.created_by_user_id),
    created_by_name: resolveActorLabel(row.created_by, tenantId),
    reversal_of_transaction_id: orNull(row.reversal_of_transaction_id),
    reversed_by_transaction_id: orNull(row.reversed_by?.[0]?.id),
    posting_date: row.posting_date?.toISOString().slice(0, 10) ?? null,
    createdAt: row.createdAt,
    item: row.item,
    location: row.location,
  };
}

/** Drops the internal ordering fields and attaches the on-hand quantity after the booking. */
function withBalance(
  row: ReturnType<typeof mapHistoryRow>,
  balances: Map<string, string>,
) {
  return {
    reference_input: row.reference_input,
    id: row.id,
    quantity: row.quantity,
    type: row.type,
    reference_id: row.reference_id,
    cost_basis: row.cost_basis,
    extended_value: row.extended_value,
    reason: row.reason,
    note: row.note,
    value_source: row.value_source,
    override_reason: row.override_reason,
    created_by_user_id: row.created_by_user_id,
    created_by_name: row.created_by_name,
    balance_after: balances.get(row.id) ?? null,
    reversal_of_transaction_id: row.reversal_of_transaction_id,
    reversed_by_transaction_id: row.reversed_by_transaction_id,
    posting_date: row.posting_date,
    createdAt: row.createdAt,
    item: row.item,
    location: row.location,
  };
}

export const STOCK_ENABLED_LOCATION_TYPES: ReadonlySet<LocationType> = new Set([
  LocationType.bin,
  LocationType.staging_tote,
]);

export interface RecordTransactionParams {
  itemId: string;
  locationId: string;
  quantity: number | Decimal;
  type: TransactionType;
  referenceId?: string;
  costBasis?: number | Decimal | null;
  reason?: StockAdjustmentReason | null;
  note?: string | null;
  valueSource?: StockAdjustmentValueSource | null;
  overrideReason?: string | null;
  createdByUserId?: string | null;
  reversalOfTransactionId?: string | null;
  /** Not persisted: AUT-1050 Gegenbuchung of an unvalued correction (see inventory-valuation.math). */
  revaluationGegenbuchung?: boolean;
  /** Not persisted: counter-booking of a manual receipt (see inventory-valuation.math). */
  receiptReversal?: boolean;
  partsReservationId?: string | null;
  movementGroupId?: string | null;
  stockTransferId?: string | null;
  /** AUT-4893: accounting day of a stocktake difference; everything else counts on the day it is booked. */
  postingDate?: Date;
}

export interface RecordTransactionsOptions {
  /**
   * Overrides the stock-eligible location types. Same-GmbH transfers write
   * ledger rows against the system in_transit locations (ruling 34).
   */
  allowedLocationTypes?: ReadonlySet<LocationType>;
  /**
   * Overrides the sites whose locations the caller may write to. Same-GmbH
   * transfer settlement uses it, with the transfer's own two endpoint sites
   * after the transfer access check: a to-site-only receiver settles against
   * the from-site in-transit location. The return before billing (AUT-4534)
   * passes the stored site of the delivery after the order access check.
   * Never pass ids taken from a request body.
   */
  authorizedSiteIds?: readonly string[];
}

interface AggregatedStockDelta {
  itemId: string;
  locationId: string;
  quantity: Decimal;
  /** Reversals may restore legacy fractional stock, so they skip the whole-unit check. */
  reversalOnly: boolean;
}

type LocationSiteIds = ReadonlyMap<string, string>;

function stockKey(delta: AggregatedStockDelta): string {
  return `${delta.itemId}-${delta.locationId}`;
}

function stocksByKey<
  T extends { catalog_item_id: string; location_id: string },
>(stocks: T[]): Map<string, T> {
  return new Map(
    stocks.map((stock) => [
      `${stock.catalog_item_id}-${stock.location_id}`,
      stock,
    ]),
  );
}

function assertStocksSettled(
  deltas: AggregatedStockDelta[],
  existing: ReadonlyMap<string, { id: string }>,
  refreshed: ReadonlyMap<string, { quantity_on_hand: Decimal }>,
): void {
  for (const delta of deltas) {
    const key = stockKey(delta);
    const stock = refreshed.get(key);
    if (!stock) {
      throw new BadRequestException(
        `Inventory stock ${existing.get(key)?.id ?? key} not found after update`,
      );
    }
    if (new Decimal(stock.quantity_on_hand).lt(0)) {
      throw new BadRequestException(
        `Insufficient Stock: Transaction would result in negative stock (${stock.quantity_on_hand.toString()}) for item ${delta.itemId} at location ${delta.locationId}`,
      );
    }
  }
}

/**
 * Locations whose stock grows per item (net of all lines of this call). A value-only
 * correction (reversing line plus re-booking) nets to zero and is no receipt.
 */
function receivingLocationIds(
  deltas: readonly AggregatedStockDelta[],
): Set<string> {
  return new Set(
    deltas.filter((delta) => delta.quantity.gt(0)).map((d) => d.locationId),
  );
}

@Injectable()
export class LedgerService {
  constructor(
    private prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    @Inject(InventoryValuationService)
    private readonly valuationService: InventoryValuationService,
  ) {}

  /**
   * Records an inventory transaction and updates the cached stock quantity.
   * Uses Prisma Interactive Transaction to ensure atomicity.
   *
   * @param params Transaction parameters
   * @returns The created InventoryTransaction record
   * @throws BadRequestException if the transaction would result in negative stock
   */
  async recordTransaction(
    params: RecordTransactionParams,
    prismaVal?: Prisma.TransactionClient,
  ) {
    // This is kept for backward compatibility if a single item is passed
    await this.recordTransactions([params], prismaVal);
  }

  /**
   * Records multiple inventory transactions and updates the cached stock quantity concurrently.
   * Uses Prisma Interactive Transaction to ensure atomicity.
   * Eliminates N+1 queries.
   * @returns the ids of the created ledger rows, in the order of `paramsArray`
   */
  async recordTransactions(
    paramsArray: RecordTransactionParams[],
    prismaVal?: Prisma.TransactionClient,
    options?: RecordTransactionsOptions,
  ): Promise<string[]> {
    if (paramsArray.length === 0) return [];

    const tx = prismaVal || this.prisma;
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds =
      options?.authorizedSiteIds ??
      (await this.siteContext.listAuthorizedSiteIds());

    const principalUserId = paramsArray.every(
      (params) => params.createdByUserId !== undefined,
    )
      ? null
      : await this.resolvePrincipalUserId(tx);
    const locationIds = [...new Set(paramsArray.map((p) => p.locationId))];
    const aggregatedDeltas = this.aggregateStockDeltas(paramsArray);
    const locationSiteIds = await this.validateLocations(
      tx,
      tenantId,
      locationIds,
      authorizedSiteIds,
      options?.allowedLocationTypes,
      receivingLocationIds(aggregatedDeltas),
    );
    const preparedValuation = await this.valuationService.prepareAndLockBatch(
      tx,
      tenantId,
      paramsArray.map((params) => ({
        itemId: params.itemId,
        siteId: this.getLocationSiteId(locationSiteIds, params.locationId),
        quantity: params.quantity,
        type: params.type,
        costBasis: params.costBasis,
        isReversal: Boolean(params.reversalOfTransactionId),
        revaluationGegenbuchung: params.revaluationGegenbuchung,
        receiptReversal: params.receiptReversal,
      })),
    );

    // After the valuation lock (same order as before, concurrent bookings queue), before any write: an overflow there would be a 500.
    const existingStocks = await this.loadExistingStocks(
      tx,
      tenantId,
      aggregatedDeltas,
      locationSiteIds,
    );
    for (const delta of aggregatedDeltas) {
      assertResultingStockWithinColumnLimit(
        existingStocks.get(stockKey(delta))?.quantity_on_hand ?? 0,
        delta.quantity,
      );
    }

    const { maxSeqByIndex, ids } = await this.persistTransactions(
      tx,
      tenantId,
      paramsArray,
      locationSiteIds,
      preparedValuation.stampedCostBasisByIndex,
      principalUserId,
    );
    await preparedValuation.commit(maxSeqByIndex);

    await this.applyStockUpdates(
      tx,
      tenantId,
      aggregatedDeltas,
      locationSiteIds,
      existingStocks,
    );
    return ids;
  }

  /**
   * Internal user id of the request principal (ADR-0044 section 3). Every ledger
   * row records who caused it; callers without a user (worker, API key) get null.
   */
  async resolvePrincipalUserId(
    tx: Prisma.TransactionClient,
  ): Promise<string | null> {
    const firebaseUid = this.tenantContext.getAuthenticatedUser()?.userId;
    if (!firebaseUid) return null;
    const user = await tx.user.findFirst({
      where: { firebaseUid },
      select: { id: true },
    });
    return user?.id ?? null;
  }

  /**
   * Validates that all destination locations exist and are eligible to hold stock.
   */
  private async validateLocations(
    tx: Prisma.TransactionClient,
    tenantId: string,
    locationIds: string[],
    authorizedSiteIds: readonly string[],
    allowedTypes?: ReadonlySet<LocationType>,
    receivingLocationIds: ReadonlySet<string> = new Set(),
  ): Promise<LocationSiteIds> {
    const enabledTypes = allowedTypes ?? STOCK_ENABLED_LOCATION_TYPES;
    const locations = await tx.storageLocation.findMany({
      where: {
        tenant_id: tenantId,
        id: { in: locationIds },
        site_id: { in: [...authorizedSiteIds] },
      },
    });
    const locationsMap = new Map(locations.map((loc) => [loc.id, loc]));

    for (const locationId of locationIds) {
      const location = locationsMap.get(locationId);
      if (!location) {
        throw new BadRequestException(`Location ${locationId} not found`);
      }
      if (!enabledTypes.has(location.type)) {
        throw new BadRequestException({
          code: 'STOCK_LOCATION_NOT_STOCKABLE',
          message: 'Stock can only be stored in a storage bin.',
        });
      }
      // Only positive bookings are blocked: taking stock out of an inactive bin stays possible.
      if (
        receivingLocationIds.has(locationId) &&
        (location.is_active === false || Boolean(location.deletedAt))
      ) {
        throw locationInactive();
      }
    }

    return new Map(
      locations.map((location) => [location.id, location.site_id]),
    );
  }

  /**
   * Persists inventory transactions in bulk.
   */
  private async persistTransactions(
    tx: Prisma.TransactionClient,
    tenantId: string,
    paramsArray: RecordTransactionParams[],
    locationSiteIds: LocationSiteIds,
    stampedCostBasisByIndex: readonly (Decimal | null)[],
    principalUserId: string | null,
  ): Promise<{ maxSeqByIndex: Map<number, bigint>; ids: string[] }> {
    const transactionsData = paramsArray.map((params, index) => {
      const costBasis = stampedCostBasisByIndex[index] ?? null;
      return {
        tenant_id: tenantId,
        site_id: this.getLocationSiteId(locationSiteIds, params.locationId),
        item_id: params.itemId,
        location_id: params.locationId,
        quantity: new Decimal(params.quantity.toString()),
        type: params.type,
        reference_id: params.referenceId,
        ...(params.partsReservationId !== undefined && {
          parts_reservation_id: params.partsReservationId,
        }),
        ...(params.movementGroupId !== undefined && {
          movement_group_id: params.movementGroupId,
        }),
        ...(params.stockTransferId !== undefined && {
          stock_transfer_id: params.stockTransferId,
        }),
        ...(params.reason !== undefined && {
          reason: params.reason,
        }),
        ...(params.note !== undefined && {
          note: params.note,
        }),
        ...(params.valueSource !== undefined && {
          value_source: params.valueSource,
        }),
        ...(params.overrideReason !== undefined && {
          override_reason: params.overrideReason,
        }),
        created_by_user_id:
          params.createdByUserId !== undefined
            ? params.createdByUserId
            : principalUserId,
        ...(params.reversalOfTransactionId !== undefined && {
          reversal_of_transaction_id: params.reversalOfTransactionId,
        }),
        ...(params.postingDate !== undefined && {
          posting_date: params.postingDate,
        }),
        cost_basis: costBasis,
      };
    });

    const maxSeqByIndex = new Map<number, bigint>();
    const ids: string[] = [];
    for (const chunk of chunkArray(transactionsData, 1_500)) {
      const created = await tx.inventoryTransaction.createManyAndReturn({
        data: chunk,
        select: { id: true, seq: true },
      });
      // `ids` grows in `paramsArray` order, so its length is the chunk offset.
      const offset = ids.length;
      created.forEach((row, idx) => {
        maxSeqByIndex.set(offset + idx, row.seq);
        ids.push(row.id);
      });
    }
    return { maxSeqByIndex, ids };
  }

  /**
   * Aggregates quantities by stock key to prevent multiple concurrent mutations
   * for the same item/location in a single transaction.
   */
  private aggregateStockDeltas(
    paramsArray: RecordTransactionParams[],
  ): AggregatedStockDelta[] {
    const aggregatedStocks = new Map<string, AggregatedStockDelta>();

    for (const params of paramsArray) {
      const stockKey = `${params.itemId}-${params.locationId}`;
      const existing = aggregatedStocks.get(stockKey);
      const paramQty = new Decimal(params.quantity);
      const isReversal = Boolean(params.reversalOfTransactionId);

      if (existing) {
        existing.quantity = existing.quantity.add(paramQty);
        existing.reversalOnly = existing.reversalOnly && isReversal;
      } else {
        aggregatedStocks.set(stockKey, {
          itemId: params.itemId,
          locationId: params.locationId,
          quantity: paramQty,
          reversalOnly: isReversal,
        });
      }
    }

    return Array.from(aggregatedStocks.values());
  }

  /** Current stock rows of the booked bins, keyed like the deltas. */
  private async loadExistingStocks(
    tx: Prisma.TransactionClient,
    tenantId: string,
    deltas: AggregatedStockDelta[],
    locationSiteIds: LocationSiteIds,
  ) {
    return stocksByKey(
      await tx.inventoryStock.findMany({
        where: {
          tenant_id: tenantId,
          OR: deltas.map((delta) => ({
            catalog_item_id: delta.itemId,
            location_id: delta.locationId,
            site_id: this.getLocationSiteId(locationSiteIds, delta.locationId),
          })),
        },
      }),
    );
  }

  /**
   * Updates cached stock balances and guards against negative inventory on hand.
   * New stocks go in one createMany; existing stocks that change by the same quantity share one update.
   */
  private async applyStockUpdates(
    tx: Prisma.TransactionClient,
    tenantId: string,
    deltas: AggregatedStockDelta[],
    locationSiteIds: LocationSiteIds,
    existing: ReadonlyMap<string, { id: string; quantity_on_hand: Decimal }>,
  ): Promise<void> {
    const where = {
      tenant_id: tenantId,
      OR: deltas.map((delta) => ({
        catalog_item_id: delta.itemId,
        location_id: delta.locationId,
        site_id: this.getLocationSiteId(locationSiteIds, delta.locationId),
      })),
    };
    const missing = deltas.filter((delta) => !existing.has(stockKey(delta)));
    if (missing.length > 0) {
      await tx.inventoryStock.createMany({
        data: missing.map((delta) => ({
          tenant_id: tenantId,
          site_id: this.getLocationSiteId(locationSiteIds, delta.locationId),
          catalog_item_id: delta.itemId,
          location_id: delta.locationId,
          quantity_on_hand: delta.quantity,
          quantity_reserved: new Decimal(0),
        })),
      });
    }
    await this.incrementExistingStocks(tx, tenantId, deltas, existing);

    const refreshed = stocksByKey(await tx.inventoryStock.findMany({ where }));
    assertStocksSettled(deltas, existing, refreshed);
    await this.assertResultingStockWhole(tx, tenantId, deltas, refreshed);
  }

  /** The resulting on-hand quantity of whole-unit items must be whole (a whole count may repair fractional stock). */
  private async assertResultingStockWhole(
    tx: Prisma.TransactionClient,
    tenantId: string,
    deltas: AggregatedStockDelta[],
    refreshed: ReadonlyMap<string, { quantity_on_hand: Decimal }>,
  ): Promise<void> {
    // Whole results are valid for every unit: the unit lookup only runs for fractional ones.
    const checked = deltas.filter(
      (delta) =>
        !delta.reversalOnly &&
        !new Decimal(
          refreshed.get(stockKey(delta))!.quantity_on_hand,
        ).isInteger(),
    );
    if (checked.length === 0) return;
    const items = await tx.catalogItem.findMany({
      where: {
        tenant_id: tenantId,
        id: { in: [...new Set(checked.map((delta) => delta.itemId))] },
      },
      select: { id: true, unit: true },
    });
    const unitById = new Map(items.map((item) => [item.id, item.unit]));
    for (const delta of checked) {
      assertStockQuantityValid({
        unit: unitById.get(delta.itemId),
        quantity: refreshed.get(stockKey(delta))!.quantity_on_hand,
      });
    }
  }

  private async incrementExistingStocks(
    tx: Prisma.TransactionClient,
    tenantId: string,
    deltas: AggregatedStockDelta[],
    existing: ReadonlyMap<string, { id: string }>,
  ): Promise<void> {
    const stockIdsByQuantity = new Map<string, string[]>();
    for (const delta of deltas) {
      const stock = existing.get(stockKey(delta));
      if (stock) {
        const quantity = delta.quantity.toString();
        stockIdsByQuantity.set(quantity, [
          ...(stockIdsByQuantity.get(quantity) ?? []),
          stock.id,
        ]);
      }
    }
    for (const [quantity, stockIds] of stockIdsByQuantity) {
      const result = await tx.inventoryStock.updateMany({
        where: { id: { in: stockIds }, tenant_id: tenantId },
        data: { quantity_on_hand: { increment: new Decimal(quantity) } },
      });
      if (result.count !== stockIds.length) {
        throw new BadRequestException(
          `Inventory stock ${stockIds[0]} not found for current tenant`,
        );
      }
    }
  }

  private getLocationSiteId(
    locationSiteIds: LocationSiteIds,
    locationId: string,
  ): string {
    const siteId = locationSiteIds.get(locationId);
    if (!siteId) {
      throw new BadRequestException(`Location ${locationId} is missing a site`);
    }
    return siteId;
  }

  /**
   * One keyset page of an item's transactions, newest first (ADR-0035 cursor contract).
   * The limit is applied in the database query; tenant and site scope always apply and
   * the cursor is bound to endpoint, tenant, site and item.
   */
  async getTransactionHistoryPage(
    itemId: string,
    options: { limit: number; cursor?: string },
  ) {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const page = await fetchKeysetListPage(
      {
        endpoint: LIST_CURSOR_ENDPOINT.inventoryHistory,
        tenantId,
        siteId,
        filterHashInput: { itemId },
        sortField: 'createdAt',
        sortDirection: 'desc',
        sortConfig: HISTORY_SORT,
        cursor: options.cursor,
        limit: options.limit,
        baseWhere: { tenant_id: tenantId, site_id: siteId, item_id: itemId },
      },
      {
        findMany: (where, orderBy, take) =>
          this.findHistoryRows(tenantId, where, orderBy, take),
        mapRow: (row) => mapHistoryRow(row, tenantId),
        readSortValue: (row, field) =>
          field === 'seq' ? Number(row.seq) : row[field as 'createdAt'],
      },
    );
    const balances = await computeBalanceAfter(
      this.prisma,
      { tenantId, siteId, itemId },
      page.data,
    );
    return {
      ...page,
      data: await this.withReferences(
        tenantId,
        siteId,
        page.data.map((row) => withBalance(row, balances)),
      ),
    };
  }

  /** A single transaction of the item (deep links); null when it is not part of this item and scope. */
  async findTransactionHistoryEntry(itemId: string, transactionId: string) {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const [row] = await this.findHistoryRows(
      tenantId,
      {
        tenant_id: tenantId,
        site_id: siteId,
        item_id: itemId,
        id: transactionId,
      },
      [{ createdAt: 'desc' }],
      1,
    );
    if (!row) return null;
    const mapped = mapHistoryRow(row, tenantId);
    const balances = await computeBalanceAfter(
      this.prisma,
      { tenantId, siteId, itemId },
      [mapped],
    );
    const [entry] = await this.withReferences(tenantId, siteId, [
      withBalance(mapped, balances),
    ]);
    return entry;
  }

  /** Replaces the raw reference input by the classified, never-raw `reference` (AUT-1452). */
  private async withReferences<
    T extends { reference_input: LedgerReferenceRow },
  >(tenantId: string, siteId: string, entries: T[]) {
    const refs = [
      ...new Set(
        entries
          .filter(
            (e) =>
              e.reference_input.reference_id &&
              !e.reference_input.stock_transfer &&
              (!e.reference_input.workOrder ||
                e.reference_input.type === 'PURCHASE_RECEIPT'),
          )
          .map((e) => e.reference_input.reference_id as string),
      ),
    ];
    const [
      purchaseOrders,
      inventoryCounts,
      invoices,
      creditNotes,
      salesDeliveries,
    ] = refs.length
      ? await Promise.all([
          this.prisma.purchaseOrder.findMany({
            where: {
              tenant_id: tenantId,
              site_id: siteId,
              order_number: { in: refs },
            },
            select: { id: true, order_number: true },
          }),
          this.prisma.inventoryCount.findMany({
            where: {
              tenant_id: tenantId,
              site_id: siteId,
              count_number: { in: refs },
            },
            select: { id: true, count_number: true },
          }),
          this.prisma.invoice.findMany({
            where: {
              tenant_id: tenantId,
              site_id: siteId,
              invoice_number: { in: refs },
            },
            select: { id: true, invoice_number: true },
          }),
          // Not site-bound: returned goods may be put away at another site of the tenant.
          this.prisma.creditNote.findMany({
            where: { tenant_id: tenantId, credit_number: { in: refs } },
            select: { id: true, credit_number: true },
          }),
          this.prisma.salesDelivery.findMany({
            where: {
              tenant_id: tenantId,
              site_id: siteId,
              delivery_number: { in: refs },
            },
            select: { sales_order_id: true, delivery_number: true },
          }),
        ])
      : [[], [], [], [], []];
    const lookups = {
      purchaseOrders: new Map(
        purchaseOrders.map((po) => [po.order_number, po.id]),
      ),
      inventoryCounts: new Map(
        inventoryCounts.map((c) => [c.count_number, c.id]),
      ),
      invoices: new Map(
        invoices.flatMap((inv) =>
          inv.invoice_number ? [[inv.invoice_number, inv.id] as const] : [],
        ),
      ),
      creditNotes: new Map(
        creditNotes.flatMap((note) =>
          note.credit_number ? [[note.credit_number, note.id] as const] : [],
        ),
      ),
      salesDeliveries: new Map(
        salesDeliveries.map((d) => [d.delivery_number, d.sales_order_id]),
      ),
    };
    return entries.map(({ reference_input, ...rest }) => ({
      ...rest,
      reference: classifyLedgerReference(reference_input, lookups),
    }));
  }

  private async findHistoryRows(
    tenantId: string,
    where: Record<string, unknown>,
    orderBy: Record<string, unknown>[],
    take: number,
  ) {
    return await this.prisma.inventoryTransaction.findMany({
      where: where,
      select: historySelect(tenantId),
      orderBy: orderBy,
      take,
    });
  }

  /**
   * Verifies ledger integrity by comparing transaction sum with cached stock.
   * Returns true if they match, false otherwise.
   */
  async verifyLedgerIntegrity(
    itemId: string,
    locationId: string,
  ): Promise<boolean> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const [transactions, stock] = await Promise.all([
      this.prisma.inventoryTransaction.findMany({
        where: {
          tenant_id: tenantId,
          item_id: itemId,
          location_id: locationId,
          site_id: siteId,
        },
      }),
      this.prisma.inventoryStock.findFirst({
        where: {
          tenant_id: tenantId,
          catalog_item_id: itemId,
          location_id: locationId,
          site_id: siteId,
        },
      }),
    ]);

    const sumFromTransactions = transactions.reduce(
      (sum, tx) => sum.add(new Decimal(tx.quantity)),
      new Decimal(0),
    );

    const onHand = stock ? new Decimal(stock.quantity_on_hand) : new Decimal(0);
    return sumFromTransactions.equals(onHand);
  }
}
