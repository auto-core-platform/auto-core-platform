import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { Prisma, TransactionType, LocationType } from '@prisma/client';
import type { StockMoveService } from '../../inventory/stock-move.service.js';
import type { AtpService } from '../../inventory/atp.service.js';
import type {
  InventoryValuationService,
  PreparedValuationBatch,
} from '../../inventory/inventory-valuation.service.js';

import {
  addPickStockUpdates,
  buildPickSaleIssues,
  loadSalesPickPlan,
  quantityLeftForAllocation,
  releaseConsumedReservations,
  settleSalesPicks,
  type SaleIssue,
  type SaleStockLine,
} from './invoice-sales-picks.helpers.js';
import { salesStockInsufficientError } from './sales-stock-errors.js';

import Decimal = Prisma.Decimal;

type StockUpdate = {
  catalog_item_id: string;
  stockId: string;
  locationId: string;
  quantityToDeduct: Decimal;
};

type SaleStockCandidate = {
  id: string;
  catalog_item_id: string;
  location_id: string;
  quantityAvailable: Decimal;
};

export interface SaleInventoryDeductionParams {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
  invoiceItems: SaleStockLine[];
  /** Reference of the stock bookings; the delivery number for a handover (AUT-4530). */
  invoiceNumber: string;
  atpService: AtpService;
  inventoryValuationService?: InventoryValuationService;
  /** Internal id of the user who finalizes the invoice; stamped on every SALE_ISSUE row. */
  createdByUserId?: string | null;
  /** Sales order of the invoice: its open picks are consumed first and the rest is released. */
  salesOrderId?: string | null;
  stockMoveService?: StockMoveService;
}

/** Which stored stock booking belongs to which line; a line can have several. */
export interface SaleStockBooking {
  itemId: string;
  transactionId: string;
}

export async function processSaleInventoryDeduction({
  tx,
  tenantId,
  siteId,
  invoiceItems,
  invoiceNumber,
  atpService,
  inventoryValuationService,
  createdByUserId = null,
  salesOrderId = null,
  stockMoveService,
}: SaleInventoryDeductionParams): Promise<SaleStockBooking[]> {
  const pickPlan = await loadSalesPickPlan(
    tx,
    tenantId,
    salesOrderId,
    invoiceItems,
    stockMoveService,
  );
  const uniqueCatalogItemIds = [
    ...new Set(
      invoiceItems
        .map((item) => item.catalog_item_id)
        .filter((id): id is string => typeof id === 'string'),
    ),
  ];

  const stockMap = new Map<string, SaleStockCandidate[]>();
  if (uniqueCatalogItemIds.length > 0) {
    const stocks = await tx.inventoryStock.findMany({
      where: {
        tenant_id: tenantId,
        catalog_item_id: { in: uniqueCatalogItemIds },
        location: {
          tenant_id: tenantId,
          site_id: siteId,
          type: {
            notIn: [
              LocationType.staging_tote,
              LocationType.in_transit,
              LocationType.blocked,
            ],
          },
        },
      },
      orderBy: [{ quantity_on_hand: 'desc' }, { location_id: 'asc' }],
    });
    stocks.forEach((stock) => {
      const list = stockMap.get(stock.catalog_item_id) || [];
      const totals = atpService.calculateAtp(stock, {
        operation: 'sales_allocation',
        stockId: stock.id,
        locationId: stock.location_id,
        tenantId,
        siteId,
      });
      list.push({
        id: stock.id,
        catalog_item_id: stock.catalog_item_id,
        location_id: stock.location_id,
        quantityAvailable: totals.quantityAvailable,
      });
      stockMap.set(stock.catalog_item_id, list);
    });
  }

  const stockUpdatesMap = new Map<string, StockUpdate>();
  const saleIssues = buildPickSaleIssues(pickPlan, {
    tenantId,
    invoiceNumber,
    createdByUserId,
  });
  await addPickStockUpdates(tx, tenantId, pickPlan, stockUpdatesMap);

  for (const [index, item] of invoiceItems.entries()) {
    if (!item.catalog_item_id) continue;

    const quantityToDeduct = new Decimal(item.quantity);
    if (!quantityToDeduct.isFinite() || quantityToDeduct.lte(0)) {
      throw new BadRequestException(
        `Invalid inventory quantity for item ${item.description}. Stock-tracked items require a positive quantity.`,
      );
    }

    const stocks = stockMap.get(item.catalog_item_id) || [];
    // Picks of the order already cover part of the item; today's allocation takes the rest.
    let remainingQuantity = quantityLeftForAllocation(
      pickPlan,
      item.id,
      quantityToDeduct,
    );

    remainingQuantity = allocateFromStocks({
      item,
      stocks,
      remainingQuantity,
      tenantId,
      siteId,
      invoiceNumber,
      createdByUserId,
      stockUpdatesMap,
      saleIssues,
    });

    if (remainingQuantity.gt(0)) {
      throw await salesStockInsufficientError({
        tx,
        tenantId,
        invoiceItems,
        failedIndex: index,
        missing: remainingQuantity,
        pickPlan,
      });
    }
  }

  const stockUpdates = Array.from(stockUpdatesMap.values()).sort(
    (left, right) =>
      left.catalog_item_id.localeCompare(right.catalog_item_id) ||
      left.locationId.localeCompare(right.locationId),
  );
  const transactionCreations = saleIssues.map((issue) => issue.row);
  const preparedValuation = await prepareSaleValuationBatch(
    tx,
    tenantId,
    transactionCreations,
    inventoryValuationService,
  );

  await lockSaleStockRows(tx, tenantId, stockUpdates);

  await releaseConsumedReservations(tx, atpService, tenantId, pickPlan);

  for (const update of stockUpdates) {
    await atpService.deductOnHandForSale(
      {
        stockId: update.stockId,
        quantity: update.quantityToDeduct,
        tenantId,
        siteId,
      },
      tx,
    );
  }

  if (transactionCreations.length > 0) {
    await persistSaleTransactionsWithValuation(
      tx,
      transactionCreations,
      preparedValuation,
    );
  }

  await settleSalesPicks(
    tx,
    { atpService, stockMoveService },
    tenantId,
    pickPlan,
  );
  return saleIssues.map(({ itemId, row }) => ({
    itemId,
    transactionId: row.id,
  }));
}

interface AllocateFromStocksParams {
  item: SaleStockLine;
  stocks: SaleStockCandidate[];
  remainingQuantity: Decimal;
  tenantId: string;
  siteId: string;
  invoiceNumber: string;
  createdByUserId: string | null;
  stockUpdatesMap: Map<string, StockUpdate>;
  saleIssues: SaleIssue[];
}

/** Today's allocation: takes the quantity from the available stocks in order; returns what is left. */
function allocateFromStocks({
  item,
  stocks,
  remainingQuantity,
  tenantId,
  siteId,
  invoiceNumber,
  createdByUserId,
  stockUpdatesMap,
  saleIssues,
}: AllocateFromStocksParams): Decimal {
  const catalogItemId = item.catalog_item_id as string;
  let remaining = remainingQuantity;
  for (const stock of stocks) {
    if (remaining.isZero()) break;
    if (!stock.quantityAvailable.gt(0)) continue;

    const quantityFromStock = remaining.lt(stock.quantityAvailable)
      ? remaining
      : stock.quantityAvailable;
    const compositeKey = `${catalogItemId}_${stock.location_id}`;
    const existingUpdate = stockUpdatesMap.get(compositeKey) || {
      catalog_item_id: catalogItemId,
      stockId: stock.id,
      locationId: stock.location_id,
      quantityToDeduct: new Decimal(0),
    };

    existingUpdate.quantityToDeduct =
      existingUpdate.quantityToDeduct.add(quantityFromStock);
    stockUpdatesMap.set(compositeKey, existingUpdate);
    stock.quantityAvailable = stock.quantityAvailable.sub(quantityFromStock);
    remaining = remaining.sub(quantityFromStock);

    saleIssues.push({
      itemId: item.id,
      row: {
        id: randomUUID(),
        tenant_id: tenantId,
        site_id: siteId,
        item_id: catalogItemId,
        location_id: stock.location_id,
        quantity: quantityFromStock.negated(),
        type: TransactionType.SALE_ISSUE,
        reference_id: invoiceNumber,
        created_by_user_id: createdByUserId,
      },
    });
  }

  return remaining;
}

async function prepareSaleValuationBatch(
  tx: Prisma.TransactionClient,
  tenantId: string,
  transactionCreations: readonly Prisma.InventoryTransactionCreateManyInput[],
  inventoryValuationService?: InventoryValuationService,
): Promise<PreparedValuationBatch | null> {
  if (transactionCreations.length === 0 || !inventoryValuationService) {
    return null;
  }
  return inventoryValuationService.prepareAndLockBatch(
    tx,
    tenantId,
    transactionCreations.map((entry) => ({
      itemId: entry.item_id,
      siteId: entry.site_id,
      quantity:
        typeof entry.quantity === 'string' ||
        typeof entry.quantity === 'number' ||
        entry.quantity instanceof Prisma.Decimal
          ? entry.quantity
          : entry.quantity.toFixed(),
      type: entry.type,
      costBasis: null,
    })),
  );
}

async function persistSaleTransactionsWithValuation(
  tx: Prisma.TransactionClient,
  transactionCreations: Prisma.InventoryTransactionCreateManyInput[],
  preparedValuation: PreparedValuationBatch | null,
): Promise<void> {
  if (!preparedValuation) {
    await tx.inventoryTransaction.createMany({
      data: transactionCreations,
    });
    return;
  }

  const stampedCreations = transactionCreations.map((entry, index) => ({
    ...entry,
    cost_basis: preparedValuation.stampedCostBasisByIndex[index] ?? null,
  }));
  const created = await tx.inventoryTransaction.createManyAndReturn({
    data: stampedCreations,
    select: { seq: true },
  });
  const maxSeqByIndex = new Map<number, bigint>();
  created.forEach((row, index) => {
    maxSeqByIndex.set(index, row.seq);
  });
  await preparedValuation.commit(maxSeqByIndex);
}

export async function lockSaleStockRows(
  tx: Prisma.TransactionClient,
  tenantId: string,
  stockUpdates: ReadonlyArray<{ stockId: string }>,
): Promise<void> {
  const stockIds = [
    ...new Set(stockUpdates.map((update) => update.stockId)),
  ].sort((left, right) => left.localeCompare(right));
  if (stockIds.length === 0) {
    return;
  }

  // eslint-disable-next-line no-restricted-syntax -- ADR-locked canonical stock lock order prevents cross-invoice deadlocks.
  await tx.$queryRaw`
    SELECT id
    FROM inventory_stocks
    WHERE tenant_id = ${tenantId}
      AND id IN (${Prisma.join(stockIds)})
    ORDER BY id
    FOR UPDATE
  `;
}
