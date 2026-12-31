import {
  BadRequestException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import {
  LocationType,
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
  TransactionType,
  WorkshopLineItemType,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import type { RecordTransactionParams } from '../inventory/ledger.service.js';
import type { PickWorkshopPartsDto } from './dto/pick-workshop-parts.dto.js';
import { isFractionalUnit } from './workshop-pick-units.js';
import {
  pickInsufficientStockError,
  pickLineNotCatalogBackedError,
  pickQuantityNotWholeError,
  pickQuantityExceedsReservedError,
  pickSourceBinMissingError,
  pickSourceLocationUnavailableError,
  pickSourceStockUnavailableError,
  pickStagingIncompleteError,
  pickStockMissingError,
} from './workshop-pick-errors.js';

import Decimal = Prisma.Decimal;

export const PICK_ELIGIBLE_ORDER_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
];

export type RequestedPick = {
  workshopTaskLineItemId: string;
  quantity: Decimal;
  /** AUT-4086: the part of `quantity` to take from named source bins (bin id → quantity). */
  bins?: Map<string, Decimal>;
};

export type PickLine = {
  id: string;
  workshop_task_id: string;
  item_no: string;
  catalog_item_id: string | null;
  quantity: Decimal;
  part_execution_status: WorkshopPartLineExecutionStatus | null;
  /** Unit of the catalog item; decides whether fractions may be picked (AUT-2057). */
  unit?: string | null;
};

export type ReservationSlice = {
  id: string;
  workshop_task_line_item_id: string;
  quantity: Decimal;
  quantity_received: Decimal;
  quantity_staged: Decimal;
  quantity_consumed: Decimal;
  quantity_returned: Decimal;
  kind: PartsReservationKind;
  status: PartsReservationStatus;
  location_id: string | null;
  tote_cost_basis: Decimal | null;
  createdAt: Date;
  requisition_line?: { requisition_id: string } | null;
};

export type SourceStock = {
  id: string;
  catalog_item_id: string;
  location_id: string;
  quantity_on_hand: Decimal;
  quantity_reserved: Decimal;
};

export type StagePlan = {
  line: PickLine;
  reservation: ReservationSlice;
  sourceStock: SourceStock;
  quantity: Decimal;
  costBasis: Decimal | null;
};

export type PickContextResult = {
  lines: Map<string, PickLine>;
  reservationsByLine: Map<string, ReservationSlice[]>;
};

export type SourceLocationSlice = {
  id: string;
  type: string;
  deletedAt: Date | null;
  site_id: string;
};

export type SourceStocksAndLocationsResult = {
  stockByKey: Map<string, SourceStock>;
  sourceLocationById: Map<string, SourceLocationSlice>;
};

export type MovedLineAllocation = {
  sourceLocationId: string;
  quantity: number;
  referenceId: string;
};

export type MovedLineResult = {
  workshopTaskLineItemId: string;
  movedQuantity: number;
  allocations: MovedLineAllocation[];
};

export type LockRowsFn = (
  tx: Prisma.TransactionClient,
  tableName:
    | 'workshop_tasks'
    | 'workshop_task_line_items'
    | 'parts_reservations'
    | 'inventory_stocks',
  tenantId: string,
  ids: readonly string[],
) => Promise<void>;

/** Turns the requested picks into the picks to execute, after the context rows are locked. */
export type ResolvePicksFn = (
  tx: Prisma.TransactionClient,
  tenantId: string,
  requestedPicks: Map<string, RequestedPick>,
) => Promise<Map<string, RequestedPick>>;

/**
 * Async. Reads the requests as absolute issued totals per line and returns what is still missing: total minus
 * the quantity already staged or consumed on the line's reservations. Called with the lines and reservations
 * locked, so the issued quantity cannot change before the picks run. Lines at or above their total are dropped.
 */
export const resolveMissingToTotals: ResolvePicksFn = async (
  tx,
  tenantId,
  requestedPicks,
) => {
  const reservations = await tx.partsReservation.findMany({
    where: {
      tenant_id: tenantId,
      workshop_task_line_item_id: { in: [...requestedPicks.keys()] },
      status: { not: PartsReservationStatus.CANCELLED },
    },
    select: {
      workshop_task_line_item_id: true,
      quantity_staged: true,
      quantity_consumed: true,
    },
  });
  const issuedByLine = new Map<string, Decimal>();
  for (const reservation of reservations) {
    const lineId = reservation.workshop_task_line_item_id;
    issuedByLine.set(
      lineId,
      (issuedByLine.get(lineId) ?? new Decimal(0))
        .add(reservation.quantity_staged)
        .add(reservation.quantity_consumed),
    );
  }
  const missing = new Map<string, RequestedPick>();
  for (const [lineId, pick] of requestedPicks) {
    const delta = pick.quantity.sub(issuedByLine.get(lineId) ?? 0);
    if (delta.gt(0)) {
      missing.set(lineId, { ...pick, quantity: delta });
    }
  }
  return missing;
};

/**
 * Pure function. Computes `quantity - quantityReceived`.
 * Throws `InternalServerErrorException` if the result is negative.
 */
export function getUnstagedQuantity(
  quantity: Decimal,
  quantityReceived: Decimal,
): Decimal {
  const unstagedQuantity = quantity.sub(quantityReceived);
  if (unstagedQuantity.lt(0)) {
    throw new InternalServerErrorException(
      'Parts reservation invariant failed: received quantity exceeds reservation quantity',
    );
  }
  return unstagedQuantity;
}

function addBinQuantity(
  pick: RequestedPick,
  binId: string | undefined,
  quantity: Decimal,
): void {
  if (!binId) return;
  pick.bins ??= new Map();
  pick.bins.set(binId, quantity.add(pick.bins.get(binId) ?? 0));
}

/**
 * Pure function. Takes `quantity` from the reservations in order (only those at `binId` when given), on top of what
 * `taken` already holds; returns what could not be taken.
 */
function takeFromReservations(
  reservations: readonly ReservationSlice[],
  taken: Map<ReservationSlice, Decimal>,
  quantity: Decimal,
  binId?: string,
): Decimal {
  let remaining = quantity;
  for (const reservation of reservations) {
    if (remaining.lte(0)) break;
    if (binId && reservation.location_id !== binId) continue;
    const already = taken.get(reservation) ?? new Decimal(0);
    const available = getUnstagedQuantity(
      reservation.quantity,
      reservation.quantity_received,
    ).sub(already);
    if (available.lte(0)) continue;
    const slice = Decimal.min(remaining, available);
    taken.set(reservation, already.add(slice));
    remaining = remaining.sub(slice);
  }
  return remaining;
}

/** Pure function. What the pick takes from each reservation: named bins first, so the rest cannot use them up. */
function takeForPick(
  reservations: readonly ReservationSlice[],
  pick: RequestedPick,
): { taken: Map<ReservationSlice, Decimal>; missing: Decimal } {
  const taken = new Map<ReservationSlice, Decimal>();
  let unnamed = pick.quantity;
  let missing = new Decimal(0);
  for (const [binId, quantity] of pick.bins ?? []) {
    missing = missing.add(
      takeFromReservations(reservations, taken, quantity, binId),
    );
    unnamed = unnamed.sub(quantity);
  }
  missing = missing.add(takeFromReservations(reservations, taken, unnamed));
  return { taken, missing };
}

/**
 * Pure function. Aggregates pick quantities by line item id.
 * Throws `BadRequestException` if any quantity is <= 0.
 */
export function aggregateRequestedPicks(
  items: PickWorkshopPartsDto['items'],
): Map<string, RequestedPick> {
  const requestedPicks = new Map<string, RequestedPick>();

  for (const item of items) {
    const quantity = new Decimal(item.quantity);
    if (quantity.lte(0)) {
      throw new BadRequestException('Pick quantity must be greater than zero');
    }

    const pick = requestedPicks.get(item.workshopTaskLineItemId) ?? {
      workshopTaskLineItemId: item.workshopTaskLineItemId,
      quantity: new Decimal(0),
    };
    pick.quantity = pick.quantity.add(quantity);
    addBinQuantity(pick, item.sourceLocationId, quantity);
    requestedPicks.set(item.workshopTaskLineItemId, pick);
  }

  return requestedPicks;
}

/**
 * Pure function. Iterates requestedPicks, validates lines, and allocates quantities
 * from OPEN reservations using FIFO order.
 */
export function calculatePickAllocations(
  lines: Map<string, PickLine>,
  reservationsByLine: Map<string, ReservationSlice[]>,
  requestedPicks: Map<string, RequestedPick>,
): Array<{ line: PickLine; reservation: ReservationSlice; quantity: Decimal }> {
  const preliminaryPlans: Array<{
    line: PickLine;
    reservation: ReservationSlice;
    quantity: Decimal;
  }> = [];

  for (const requestedPick of requestedPicks.values()) {
    const line = lines.get(requestedPick.workshopTaskLineItemId);
    if (!line) {
      throw new NotFoundException(
        `Line item ${requestedPick.workshopTaskLineItemId} not found`,
      );
    }
    assertCatalogBackedPickLines([line]);
    for (const quantity of [
      requestedPick.quantity,
      ...(requestedPick.bins?.values() ?? []),
    ]) {
      assertQuantityAllowedForUnit(line, quantity);
    }

    const reservations = (reservationsByLine.get(line.id) ?? []).filter(
      (reservation) => reservation.status === PartsReservationStatus.OPEN,
    );
    const availableQuantity = reservations.reduce(
      (sum, reservation) =>
        sum.add(
          getUnstagedQuantity(
            reservation.quantity,
            reservation.quantity_received,
          ),
        ),
      new Decimal(0),
    );

    if (availableQuantity.lt(requestedPick.quantity)) {
      throw pickQuantityExceedsReservedError({
        lineId: line.id,
        itemNo: line.item_no,
        requested: requestedPick.quantity.toString(),
        available: availableQuantity.toString(),
      });
    }

    const { taken, missing } = takeForPick(reservations, requestedPick);

    if (missing.gt(0)) {
      throw pickStagingIncompleteError({
        lineId: line.id,
        itemNo: line.item_no,
      });
    }
    for (const reservation of reservations) {
      const quantity = taken.get(reservation);
      if (quantity) {
        preliminaryPlans.push({ line, reservation, quantity });
      }
    }
  }

  return preliminaryPlans;
}

/**
 * Async. Queries `inventoryTransaction` filtered by `tenant_id: tenantId`.
 * Returns a map keyed by `${item_id}:${location_id}`.
 */
export async function findLatestInboundCosts(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  plans: Array<{
    line: PickLine;
    reservation: ReservationSlice;
    quantity: Decimal;
  }>,
): Promise<Map<string, Decimal | null>> {
  const pairs = [
    ...new Map(
      plans
        .filter((plan) => plan.reservation.quantity_received.eq(0))
        .map((plan) => {
          const pair = {
            item_id: plan.line.catalog_item_id as string,
            location_id: plan.reservation.location_id as string,
          };
          return [`${pair.item_id}:${pair.location_id}`, pair];
        }),
    ).values(),
  ];
  if (pairs.length === 0) {
    return new Map();
  }

  const inboundTransactions = await tx.inventoryTransaction.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      OR: pairs.flatMap((pair) => [
        {
          item_id: pair.item_id,
          location_id: pair.location_id,
          type: TransactionType.PURCHASE_RECEIPT,
          // Neither a counter-booking nor a reversed receipt (e.g. a typo price) sets the cost.
          quantity: { gt: 0 },
          reversal_of_transaction_id: null,
          reversed_by: { none: {} },
        },
        {
          item_id: pair.item_id,
          location_id: pair.location_id,
          type: TransactionType.INITIAL_BALANCE,
        },
        {
          item_id: pair.item_id,
          location_id: pair.location_id,
          type: TransactionType.TRANSFER_IN,
        },
        {
          item_id: pair.item_id,
          location_id: pair.location_id,
          type: TransactionType.ADJUSTMENT,
          quantity: { gt: 0 },
        },
        {
          // AUT-4534: sold goods that came back before billing.
          item_id: pair.item_id,
          location_id: pair.location_id,
          type: TransactionType.SALE_ISSUE,
          quantity: { gt: 0 },
        },
      ]),
    },
    select: {
      item_id: true,
      location_id: true,
      cost_basis: true,
    },
    orderBy: [{ createdAt: 'desc' }, { seq: 'desc' }],
  });
  const costs = new Map<string, Decimal | null>();
  for (const transaction of inboundTransactions) {
    const key = `${transaction.item_id}:${transaction.location_id}`;
    if (!costs.has(key)) {
      costs.set(key, transaction.cost_basis);
    }
  }
  return costs;
}

function itemNoByCatalogItemId(
  plans: ReadonlyArray<{ line: PickLine }>,
  catalogItemId: string,
): string {
  return (
    plans.find((plan) => plan.line.catalog_item_id === catalogItemId)?.line
      .item_no ?? catalogItemId
  );
}

function assertCatalogBackedPickLines(
  lines: ReadonlyArray<{ catalog_item_id: string | null }>,
): void {
  if (lines.some((line) => !line.catalog_item_id)) {
    throw pickLineNotCatalogBackedError();
  }
}

/** AUT-2057: piece articles are picked in whole numbers; only litre/metre-like units take decimals. */
function assertQuantityAllowedForUnit(line: PickLine, quantity: Decimal): void {
  if (quantity.isInteger() || isFractionalUnit(line.unit)) return;
  throw pickQuantityNotWholeError({
    itemNo: line.item_no,
    unit: line.unit ?? '',
  });
}

/**
 * Async. Loads lines and reservations for the requested pick context and acquires row-level locks.
 */
export async function loadAndLockPickContext(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  requestedPicks: Map<string, RequestedPick>,
  lockRows: LockRowsFn,
): Promise<PickContextResult> {
  const requestedLineIds = [...requestedPicks.keys()];
  const lineWhere: Prisma.WorkshopTaskLineItemWhereInput = {
    tenant_id: tenantId,
    id: { in: requestedLineIds },
    type: WorkshopLineItemType.PART,
    // NULL means a free-text line; SQL `<> CANCELLED` would drop it before the catalog check.
    OR: [
      { part_execution_status: null },
      {
        part_execution_status: {
          not: WorkshopPartLineExecutionStatus.CANCELLED,
        },
      },
    ],
    workshop_task: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
    },
  };
  const initialLines = await tx.workshopTaskLineItem.findMany({
    where: lineWhere,
    select: {
      id: true,
      workshop_task_id: true,
      item_no: true,
      catalog_item_id: true,
      quantity: true,
      part_execution_status: true,
      catalog_item: { select: { unit: true } },
    },
  });

  if (initialLines.length !== requestedLineIds.length) {
    throw new NotFoundException(
      'One or more workshop part line items were not found for this order',
    );
  }
  assertCatalogBackedPickLines(initialLines);

  await lockRows(tx, 'workshop_tasks', tenantId, [
    ...new Set(initialLines.map((line) => line.workshop_task_id)),
  ]);
  const lines = await tx.workshopTaskLineItem.findMany({
    where: lineWhere,
    select: {
      id: true,
      workshop_task_id: true,
      item_no: true,
      catalog_item_id: true,
      quantity: true,
      part_execution_status: true,
      catalog_item: { select: { unit: true } },
    },
  });
  await lockRows(
    tx,
    'workshop_task_line_items',
    tenantId,
    lines.map((line) => line.id),
  );

  const reservations = await tx.partsReservation.findMany({
    where: {
      tenant_id: tenantId,
      workshop_task_line_item_id: { in: lines.map((line) => line.id) },
      kind: PartsReservationKind.ON_HAND,
      status: {
        // FULFILLED: issued quantity counts towards a fully staged line.
        in: [
          PartsReservationStatus.OPEN,
          PartsReservationStatus.STAGED,
          PartsReservationStatus.FULFILLED,
        ],
      },
    },
    select: {
      id: true,
      workshop_task_line_item_id: true,
      quantity: true,
      quantity_received: true,
      quantity_staged: true,
      quantity_consumed: true,
      quantity_returned: true,
      kind: true,
      status: true,
      location_id: true,
      tote_cost_basis: true,
      createdAt: true,
    },
    orderBy: [
      { workshop_task_line_item_id: 'asc' },
      { createdAt: 'asc' },
      { id: 'asc' },
    ],
  });
  await lockRows(
    tx,
    'parts_reservations',
    tenantId,
    reservations.map((reservation) => reservation.id),
  );

  const linesById = new Map<string, PickLine>(
    lines.map(({ catalog_item, ...line }) => [
      line.id,
      { ...line, unit: catalog_item?.unit ?? null },
    ]),
  );
  const reservationsByLine = new Map<string, ReservationSlice[]>();
  for (const reservation of reservations) {
    const lineReservations =
      reservationsByLine.get(reservation.workshop_task_line_item_id) ?? [];
    lineReservations.push(reservation);
    reservationsByLine.set(
      reservation.workshop_task_line_item_id,
      lineReservations,
    );
  }

  return {
    lines: linesById,
    reservationsByLine,
  };
}

/**
 * Async. Loads source storage locations and inventory stocks for preliminary plans.
 * Validates locations are active site bins and that stock exists for each pair.
 * Acquires row-level locks on inventory_stocks.
 */
export async function loadSourceStocksAndLocations(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  destinationLocationId: string,
  preliminaryPlans: Array<{
    line: PickLine;
    reservation: ReservationSlice;
    quantity: Decimal;
  }>,
  lockRows: LockRowsFn,
): Promise<SourceStocksAndLocationsResult> {
  const sourceLocationIds = [
    ...new Set(
      preliminaryPlans
        .map((plan) => plan.reservation.location_id)
        .filter((id): id is string => id !== null),
    ),
  ];
  const sourceLocations = await tx.storageLocation.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: sourceLocationIds },
      site_id: siteId,
      deletedAt: null,
      type: LocationType.bin,
      site: { is_active: true },
    },
    select: {
      id: true,
      type: true,
      deletedAt: true,
      site_id: true,
    },
  });
  const sourceLocationById = new Map(
    sourceLocations.map((location) => [location.id, location]),
  );
  const missingLocationId = sourceLocationIds.find(
    (locationId) => !sourceLocationById.has(locationId),
  );
  if (missingLocationId) {
    throw pickSourceLocationUnavailableError(missingLocationId);
  }
  const planWithoutBin = preliminaryPlans.find(
    (plan) =>
      plan.reservation.location_id === null ||
      !sourceLocationById.has(plan.reservation.location_id),
  );
  if (planWithoutBin) {
    throw pickSourceBinMissingError(planWithoutBin.line.item_no);
  }

  const sourceStockPairs = [
    ...new Map(
      preliminaryPlans.map((plan) => {
        const pair = {
          catalog_item_id: plan.line.catalog_item_id as string,
          location_id: plan.reservation.location_id as string,
        };
        return [`${pair.catalog_item_id}:${pair.location_id}`, pair];
      }),
    ).values(),
  ];
  const stockPairs = [
    ...new Map(
      sourceStockPairs.flatMap((pair) => {
        return [
          [`${pair.catalog_item_id}:${pair.location_id}`, pair],
          [
            `${pair.catalog_item_id}:${destinationLocationId}`,
            {
              catalog_item_id: pair.catalog_item_id,
              location_id: destinationLocationId,
            },
          ],
        ];
      }),
    ).values(),
  ];
  const stocks = await tx.inventoryStock.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      OR: stockPairs,
    },
    select: {
      id: true,
      catalog_item_id: true,
      location_id: true,
      quantity_on_hand: true,
      quantity_reserved: true,
    },
  });
  const stockByKey = new Map(
    stocks.map((stock) => [
      `${stock.catalog_item_id}:${stock.location_id}`,
      stock,
    ]),
  );
  const missingStockPair = sourceStockPairs.find(
    (pair) => !stockByKey.has(`${pair.catalog_item_id}:${pair.location_id}`),
  );
  if (missingStockPair) {
    throw pickStockMissingError({
      itemId: missingStockPair.catalog_item_id,
      locationId: missingStockPair.location_id,
      itemNo: itemNoByCatalogItemId(
        preliminaryPlans,
        missingStockPair.catalog_item_id,
      ),
    });
  }

  await lockRows(
    tx,
    'inventory_stocks',
    tenantId,
    stocks.map((stock) => stock.id),
  );

  return { stockByKey, sourceLocationById };
}

/**
 * Async orchestrator. Calls `calculatePickAllocations` to build preliminary plans,
 * loads/validates source stocks and locations, finds latest inbound costs,
 * validates ATP invariant, then maps everything into `StagePlan[]`.
 */
export async function buildStagePlans(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  destinationLocationId: string,
  lines: Map<string, PickLine>,
  reservationsByLine: Map<string, ReservationSlice[]>,
  requestedPicks: Map<string, RequestedPick>,
  lockRows: LockRowsFn,
): Promise<StagePlan[]> {
  const preliminaryPlans = calculatePickAllocations(
    lines,
    reservationsByLine,
    requestedPicks,
  );

  const { stockByKey } = await loadSourceStocksAndLocations(
    tx,
    tenantId,
    siteId,
    destinationLocationId,
    preliminaryPlans,
    lockRows,
  );

  // Validate ATP invariant: on_hand >= reserved >= requested
  const requestedByStock = new Map<string, Decimal>();
  for (const plan of preliminaryPlans) {
    const key = `${plan.line.catalog_item_id}:${plan.reservation.location_id}`;
    requestedByStock.set(
      key,
      (requestedByStock.get(key) ?? new Decimal(0)).add(plan.quantity),
    );
  }
  for (const [key, quantity] of requestedByStock) {
    const stock = stockByKey.get(key);
    if (!stock) {
      continue;
    }
    const quantityOnHand = new Decimal(stock.quantity_on_hand);
    const quantityReserved = new Decimal(stock.quantity_reserved);
    const available = quantityOnHand.sub(quantityReserved);
    if (available.lt(0)) {
      throw new InternalServerErrorException(
        `Inventory ATP invariant failed: quantity available is negative for stock ${stock.id}`,
      );
    }
    if (quantityOnHand.lt(quantity) || quantityReserved.lt(quantity)) {
      throw pickInsufficientStockError({
        itemId: stock.catalog_item_id,
        locationId: stock.location_id,
        itemNo: itemNoByCatalogItemId(preliminaryPlans, stock.catalog_item_id),
        requested: quantity.toString(),
        available: Decimal.min(quantityOnHand, quantityReserved).toString(),
      });
    }
  }

  const inboundCosts = await findLatestInboundCosts(
    tx,
    tenantId,
    siteId,
    preliminaryPlans,
  );
  return preliminaryPlans.map((plan) => {
    const sourceStock = stockByKey.get(
      `${plan.line.catalog_item_id}:${plan.reservation.location_id}`,
    );
    if (!sourceStock) {
      throw pickSourceStockUnavailableError();
    }
    const costBasis = plan.reservation.quantity_received.eq(0)
      ? (inboundCosts.get(
          `${plan.line.catalog_item_id}:${plan.reservation.location_id}`,
        ) ?? null)
      : plan.reservation.tote_cost_basis;
    return { ...plan, sourceStock, costBasis };
  });
}

/**
 * Pure function. Builds ledger transaction parameters (TRANSFER_OUT and TRANSFER_IN pairs) for staging plans.
 */
export function buildLedgerTransactions(
  plans: StagePlan[],
  destinationLocationId: string,
  transferGroupId: string,
): RecordTransactionParams[] {
  return plans.flatMap((plan, index) => {
    const referenceId = `${transferGroupId}:${plan.line.id}:${index + 1}`;
    return [
      {
        itemId: plan.line.catalog_item_id as string,
        locationId: plan.reservation.location_id as string,
        quantity: plan.quantity.negated(),
        type: TransactionType.TRANSFER_OUT,
        referenceId,
        costBasis: plan.costBasis,
        partsReservationId: plan.reservation.id,
      },
      {
        itemId: plan.line.catalog_item_id as string,
        locationId: destinationLocationId,
        quantity: plan.quantity,
        type: TransactionType.TRANSFER_IN,
        referenceId,
        costBasis: plan.costBasis,
        partsReservationId: plan.reservation.id,
      },
    ];
  });
}

/**
 * Pure function. Calculates cumulative staged quantities by line item id.
 */
export function calculateStagedQuantitiesByLine(
  plans: StagePlan[],
  reservationsByLine: Map<string, ReservationSlice[]>,
): Map<string, Decimal> {
  const stagedByLine = new Map<string, Decimal>();
  for (const [lineId, reservations] of reservationsByLine) {
    stagedByLine.set(
      lineId,
      reservations.reduce(
        (sum, reservation) =>
          sum
            .add(reservation.quantity_staged)
            .add(reservation.quantity_consumed),
        new Decimal(0),
      ),
    );
  }
  for (const plan of plans) {
    stagedByLine.set(
      plan.line.id,
      (stagedByLine.get(plan.line.id) ?? new Decimal(0)).add(plan.quantity),
    );
  }
  return stagedByLine;
}

/**
 * Pure function. Identifies line IDs that have reached or exceeded their target quantity.
 */
export function findFullyStagedLineIds(
  plans: StagePlan[],
  stagedByLine: Map<string, Decimal>,
): string[] {
  return [
    ...new Set(
      plans
        .filter(({ line }) =>
          (stagedByLine.get(line.id) ?? new Decimal(0)).gte(line.quantity),
        )
        .map((plan) => plan.line.id),
    ),
  ];
}

/**
 * Pure function. Constructs the movedLines response structure grouped by workshop line item.
 */
export function buildMovedLines(
  plans: StagePlan[],
  transferGroupId: string,
): MovedLineResult[] {
  const plansByLine = new Map<
    string,
    Array<{ plan: StagePlan; index: number }>
  >();
  for (const [index, plan] of plans.entries()) {
    const linePlans = plansByLine.get(plan.line.id) ?? [];
    linePlans.push({ plan, index });
    plansByLine.set(plan.line.id, linePlans);
  }
  return [...plansByLine.values()].map((linePlans) => ({
    workshopTaskLineItemId: linePlans[0].plan.line.id,
    movedQuantity: linePlans
      .reduce((sum, { plan }) => sum.add(plan.quantity), new Decimal(0))
      .toNumber(),
    allocations: linePlans.map(({ plan, index }) => ({
      sourceLocationId: plan.reservation.location_id as string,
      quantity: plan.quantity.toNumber(),
      referenceId: `${transferGroupId}:${plan.line.id}:${index + 1}`,
    })),
  }));
}
