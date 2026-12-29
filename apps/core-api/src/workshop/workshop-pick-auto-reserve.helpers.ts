import { UnprocessableEntityException } from '@nestjs/common';
import {
  LocationType,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
  WorkshopTaskStatus,
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
  PurchaseOrderStatus,
} from '@prisma/client';
import { findLineReservations } from '../parts-requisition/parts-requisition-lifecycle.queries.js';
import {
  assertLineAllocationFits,
  lineAllocationRoom,
} from '../parts-requisition/parts-requisition-lifecycle.validation.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { pickQuantityExceedsLineError } from './workshop-pick-errors.js';
import type { AtpService } from '../inventory/atp.service.js';
import type {
  LockRowsFn,
  PickLine,
  RequestedPick,
  ReservationSlice,
} from './workshop-pick-allocation.helpers.js';
import {
  planLineBins,
  type PickBinPlan,
} from './workshop-pick-bin-plan.helpers.js';

import Decimal = Prisma.Decimal;

type StockCandidate = {
  id: string;
  location_id: string;
  quantity_on_hand: Decimal;
  quantity_reserved: Decimal;
};

/** Quantity of the OPEN reservations that is not yet staged to a tote. */
function openUnstaged(
  reservations: readonly Pick<
    ReservationSlice,
    'status' | 'quantity' | 'quantity_received'
  >[],
): Decimal {
  return reservations
    .filter((reservation) => reservation.status === PartsReservationStatus.OPEN)
    .reduce(
      (sum, reservation) =>
        sum.add(reservation.quantity.sub(reservation.quantity_received)),
      new Decimal(0),
    );
}

/** Stocks with free ATP at bins of the active site; the article's default bin first, then the largest free quantity. */
async function findReservableStocks(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  catalogItemId: string,
): Promise<Array<StockCandidate & { available: Decimal }>> {
  const [stocks, defaults] = await Promise.all([
    tx.inventoryStock.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        catalog_item_id: catalogItemId,
        location: {
          tenant_id: tenantId,
          site_id: siteId,
          deletedAt: null,
          type: LocationType.bin,
        },
      },
      select: {
        id: true,
        location_id: true,
        quantity_on_hand: true,
        quantity_reserved: true,
      },
    }),
    tx.catalogItemDefaultLocation.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        catalog_item_id: catalogItemId,
      },
      select: { location_id: true },
    }),
  ]);
  const defaultIds = new Set(defaults.map((entry) => entry.location_id));
  return stocks
    .map((stock) => ({
      ...stock,
      available: stock.quantity_on_hand.sub(stock.quantity_reserved),
    }))
    .filter((stock) => stock.available.gt(0))
    .sort((a, b) => {
      const byDefault =
        Number(defaultIds.has(b.location_id)) -
        Number(defaultIds.has(a.location_id));
      return byDefault !== 0 ? byDefault : b.available.cmp(a.available);
    });
}

/**
 * `requested` is the whole pick quantity and `missing` the part neither the open reservation nor free stock covers,
 * so `pickable` (open reservation + free stock) is `requested - missing`.
 */
function shortageError(
  line: PickLine,
  requested: Decimal,
  missing: Decimal,
  available: Decimal,
): UnprocessableEntityException {
  const pickable = requested.sub(missing);
  return new UnprocessableEntityException({
    code: 'PICK_STOCK_SHORTAGE',
    message: `Shortage for line ${line.id}: ${missing.toString()} more needed than available in stock (${available.toString()} available).`,
    lineId: line.id,
    itemNo: line.item_no,
    requested: requested.toString(),
    missing: missing.toString(),
    available: available.toString(),
    pickable: pickable.toString(),
  });
}

/** Locks the article's free stock rows at the site, then reads the free quantity per bin (default bin first). */
async function lockAndReadReservableStocks(
  tx: Prisma.TransactionClient,
  lockRows: LockRowsFn,
  tenantId: string,
  siteId: string,
  catalogItemId: string,
) {
  // Lock first, then read: the free quantity must not change between the read and the guarded reserve.
  const candidates = await findReservableStocks(
    tx,
    tenantId,
    siteId,
    catalogItemId,
  );
  await lockRows(
    tx,
    'inventory_stocks',
    tenantId,
    candidates.map((stock) => stock.id),
  );
  const lockedIds = new Set(candidates.map((stock) => stock.id));
  const stocks = (
    await findReservableStocks(tx, tenantId, siteId, catalogItemId)
  ).filter((stock) => lockedIds.has(stock.id));
  const totalAvailable = stocks.reduce(
    (sum, stock) => sum.add(stock.available),
    new Decimal(0),
  );
  return { stocks, totalAvailable };
}

export async function allocateReservations(
  tx: Prisma.TransactionClient,
  atp: AtpService,
  tenantId: string,
  siteId: string,
  lineId: string,
  stocks: ReadonlyArray<StockCandidate & { available: Decimal }>,
  quantity: Decimal,
): Promise<ReservationSlice[]> {
  const created: ReservationSlice[] = [];
  let remaining = quantity;
  for (const stock of stocks) {
    if (remaining.lte(0)) {
      break;
    }
    const slice = Decimal.min(remaining, stock.available);
    // The site of the stocks (the order's site), which can differ from the session's active site (AUT-3191).
    await atp.reserveOnHand({ stockId: stock.id, quantity: slice, siteId }, tx);
    const reservation = await tx.partsReservation.create({
      data: {
        tenant_id: tenantId,
        workshop_task_line_item_id: lineId,
        quantity: slice,
        kind: PartsReservationKind.ON_HAND,
        status: PartsReservationStatus.OPEN,
        location_id: stock.location_id,
      },
    });
    created.push(reservation);
    remaining = remaining.sub(slice);
  }
  return created;
}

async function reserveForLine(
  tx: Prisma.TransactionClient,
  atp: AtpService,
  lockRows: LockRowsFn,
  tenantId: string,
  siteId: string,
  line: PickLine,
  requested: Decimal,
  missing: Decimal,
): Promise<ReservationSlice[]> {
  const { stocks, totalAvailable } = await lockAndReadReservableStocks(
    tx,
    lockRows,
    tenantId,
    siteId,
    line.catalog_item_id as string,
  );
  if (totalAvailable.lt(missing)) {
    throw shortageError(
      line,
      requested,
      missing.sub(totalAvailable),
      totalAvailable,
    );
  }
  return allocateReservations(
    tx,
    atp,
    tenantId,
    siteId,
    line.id,
    stocks,
    missing,
  );
}

/**
 * Reserves up to `quantity` of a catalog line from free stock at the given site: with too little free stock only
 * the free part is booked (partial reservation) and the rest stays a Fehlmenge. Never reserves past the line
 * quantity or the free stock. Returns the new reservations (empty when not reserved).
 */
export async function tryReserveLineQuantity(
  tx: Prisma.TransactionClient,
  atp: AtpService,
  lockRows: LockRowsFn,
  params: {
    tenantId: string;
    siteId: string;
    line: Pick<PickLine, 'id' | 'catalog_item_id' | 'quantity'>;
    quantity: Decimal;
  },
): Promise<ReservationSlice[]> {
  const { tenantId, siteId, line, quantity } = params;
  if (!line.catalog_item_id || quantity.lte(0)) {
    return [];
  }
  assertLineAllocationFits(
    line.quantity,
    await findLineReservations(tx, tenantId, line.id),
    quantity,
  );
  const { stocks, totalAvailable } = await lockAndReadReservableStocks(
    tx,
    lockRows,
    tenantId,
    siteId,
    line.catalog_item_id,
  );
  const reservable = Decimal.min(quantity, totalAvailable);
  if (reservable.lte(0)) {
    return [];
  }
  return allocateReservations(
    tx,
    atp,
    tenantId,
    siteId,
    line.id,
    stocks,
    reservable,
  );
}

/**
 * Reserves stock for the part of a pick that no OPEN ON_HAND reservation covers yet, so picking works without a
 * separate reservation step. Runs with the lines and reservations locked. Throws 422 naming the shortage when the
 * site holds too little free stock. Lines that are not catalog-backed are left to the pick validation.
 */
export async function reserveMissingPickQuantities(
  tx: Prisma.TransactionClient,
  atp: AtpService,
  lockRows: LockRowsFn,
  tenantId: string,
  siteId: string,
  lines: ReadonlyMap<string, PickLine>,
  reservationsByLine: Map<string, ReservationSlice[]>,
  picks: ReadonlyMap<string, RequestedPick>,
): Promise<void> {
  for (const pick of picks.values()) {
    const line = lines.get(pick.workshopTaskLineItemId);
    if (!line?.catalog_item_id) {
      continue;
    }
    const existing = reservationsByLine.get(line.id) ?? [];
    const missing = pick.quantity.sub(openUnstaged(existing));
    if (missing.lte(0)) {
      continue;
    }
    // Counts consumed quantity and active reservations of every kind, like the manual reserve path.
    const room = lineAllocationRoom(
      line.quantity,
      await findLineReservations(tx, tenantId, line.id),
    );
    if (missing.gt(room)) {
      throw pickQuantityExceedsLineError({
        lineId: line.id,
        itemNo: line.item_no,
        requested: pick.quantity.toString(),
        open: room.add(pick.quantity.sub(missing)).toString(),
      });
    }
    const created = await reserveForLine(
      tx,
      atp,
      lockRows,
      tenantId,
      siteId,
      line,
      pick.quantity,
      missing,
    );
    reservationsByLine.set(line.id, [...existing, ...created]);
  }
}

type OrderedSlice = Pick<
  ReservationSlice,
  | 'quantity'
  | 'quantity_consumed'
  | 'quantity_returned'
  | 'quantity_received'
  | 'quantity_staged'
> & {
  purchase_order_item: {
    purchase_order: {
      id: string;
      order_number: string;
      status?: PurchaseOrderStatus;
      expected_delivery_date?: Date | null;
    };
  } | null;
};

/**
 * Quantity of a slice still on its way: without delivered pieces (AUT-4112). Consumed and returned pieces were
 * delivered too, so they are not subtracted twice.
 */
function outstanding(slice: OrderedSlice): Decimal {
  const gone = Decimal.max(
    slice.quantity_received,
    slice.quantity_consumed.add(slice.quantity_returned),
  );
  return Decimal.max(slice.quantity.sub(gone), 0);
}

const sumOutstanding = (slices: readonly OrderedSlice[]) =>
  slices.reduce((sum, slice) => sum.add(outstanding(slice)), new Decimal(0));

/** The order the supplier has: a draft is not ordered yet. */
function sentOrder(slice: OrderedSlice) {
  const order = slice.purchase_order_item?.purchase_order;
  return order && order.status !== PurchaseOrderStatus.DRAFT ? order : null;
}

/**
 * Quantity still bound to a requisition or purchase order, the part of it not ordered yet, and the first sent
 * purchase order still delivering.
 */
function summarizeOrdered(slices: readonly OrderedSlice[]) {
  // Same rule as the release: a slice with goods received or staged stays bound.
  const releasable = sumOutstanding(
    slices.filter(
      (slice) => slice.quantity_received.eq(0) && slice.quantity_staged.eq(0),
    ),
  );
  const deliveringSlice = slices.find(
    (slice) => sentOrder(slice) && outstanding(slice).gt(0),
  );
  const purchaseOrder = deliveringSlice && sentOrder(deliveringSlice);
  return {
    quantity: sumOutstanding(slices),
    requested: sumOutstanding(slices.filter((slice) => !sentOrder(slice))),
    releasable,
    purchaseOrder: purchaseOrder
      ? {
          id: purchaseOrder.id,
          number: purchaseOrder.order_number,
          expectedDeliveryDate:
            purchaseOrder.expected_delivery_date?.toISOString().slice(0, 10) ??
            null,
        }
      : null,
  };
}

/** A catalog part line with everything that may cover it. */
function pickLineSelect(tenantId: string) {
  return {
    id: true,
    catalog_item_id: true,
    quantity: true,
    parts_reservations: {
      where: {
        tenant_id: tenantId,
        OR: [
          {
            kind: PartsReservationKind.ON_HAND,
            status: {
              in: [
                PartsReservationStatus.OPEN,
                PartsReservationStatus.STAGED,
                // Issued: no longer to be picked when the line still waits for the rest (AUT-631).
                PartsReservationStatus.FULFILLED,
              ],
            },
          },
          {
            kind: PartsReservationKind.REQUISITION,
            status: {
              in: [
                PartsReservationStatus.OPEN,
                PartsReservationStatus.ORDERED,
                // Received or issued, no longer "ordered": counts as delivered below (AUT-3283).
                PartsReservationStatus.STAGED,
                PartsReservationStatus.FULFILLED,
              ],
            },
          },
        ],
      },
      select: {
        kind: true,
        quantity: true,
        quantity_received: true,
        quantity_consumed: true,
        quantity_returned: true,
        quantity_staged: true,
        status: true,
        location_id: true,
        purchase_order_item: {
          select: {
            purchase_order: {
              select: {
                id: true,
                order_number: true,
                status: true,
                expected_delivery_date: true,
              },
            },
          },
        },
      },
      // The order the pick books reservations in.
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    },
  } satisfies Prisma.WorkshopTaskLineItemSelect;
}

type CoverableLine = Prisma.WorkshopTaskLineItemGetPayload<{
  select: ReturnType<typeof pickLineSelect>;
}>;

/**
 * What covers one line waiting to be picked, given the free stock of its article that is left for it. The pick queue
 * and the "missing parts" rule both count with this.
 */
function coverPickLine(line: CoverableLine, free: Decimal) {
  const onHand = line.parts_reservations.filter(
    (reservation) => reservation.kind === PartsReservationKind.ON_HAND,
  );
  const requisitioned = line.parts_reservations.filter(
    (reservation) => reservation.kind === PartsReservationKind.REQUISITION,
  );
  const isDelivered = (reservation: { status: PartsReservationStatus }) =>
    reservation.status === PartsReservationStatus.STAGED ||
    reservation.status === PartsReservationStatus.FULFILLED;
  const ordered = summarizeOrdered(
    requisitioned.filter((reservation) => !isDelivered(reservation)),
  );
  // Returned parts left the tote again but stay counted in quantity_received (AUT-3125).
  // Partly delivered order slices count too: their pieces are no longer on order (AUT-4112).
  const received = [...onHand, ...requisitioned].reduce(
    (sum, reservation) =>
      sum.add(
        Decimal.max(
          reservation.quantity_received.sub(reservation.quantity_returned),
          0,
        ),
      ),
    new Decimal(0),
  );
  const remaining = Decimal.max(line.quantity.sub(received), new Decimal(0));
  const covered = openUnstaged(onHand);
  // Free stock is shared by every line of the same article on the order. Ordered quantity is neither a
  // Fehlmenge nor pickable: the pick can only book what is left after it (AUT-2762).
  const toCover = Decimal.max(remaining.sub(covered).sub(ordered.quantity), 0);
  const fromStock = Decimal.min(toCover, free);
  const shortage = Decimal.max(toCover.sub(fromStock), 0);
  return { onHand, remaining, covered, ordered, fromStock, shortage };
}

/** Free quantity per article at the site's bins, in one query. */
async function sumFreeStock(
  tx: Prisma.TransactionClient | PrismaService,
  tenantId: string,
  siteId: string,
  catalogItemIds: string[],
): Promise<Map<string, Decimal>> {
  const stocks = await tx.inventoryStock.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      catalog_item_id: { in: catalogItemIds },
      location: {
        tenant_id: tenantId,
        site_id: siteId,
        deletedAt: null,
        type: LocationType.bin,
      },
    },
    select: {
      catalog_item_id: true,
      quantity_on_hand: true,
      quantity_reserved: true,
    },
  });
  const free = new Map<string, Decimal>();
  for (const stock of stocks) {
    const available = stock.quantity_on_hand.sub(stock.quantity_reserved);
    if (available.lte(0)) continue;
    const sum = free.get(stock.catalog_item_id) ?? new Decimal(0);
    free.set(stock.catalog_item_id, sum.add(available));
  }
  return free;
}

export type PickLineCoverage = {
  orderId: string;
  remaining: Decimal;
  /** Open reservation quantity not yet staged. */
  covered: Decimal;
  /** What neither an open reservation, free stock nor an order covers. */
  shortage: Decimal;
  /** Quantity bound to a requisition or purchase order. */
  ordered: Decimal;
};

/**
 * AUT-4742: how the lines waiting to be picked are covered, for any number of orders with two queries. Each order starts
 * with the full free stock, as in `calculatePickAvailability`; lines of done tasks take none of it, unless
 * `includeDoneTasks` asks to count like the pick window does.
 */
export async function findPickLineCoverage(
  tx: Prisma.TransactionClient | PrismaService,
  tenantId: string,
  siteId: string,
  orderIds: string[],
  { includeDoneTasks = false }: { includeDoneTasks?: boolean } = {},
): Promise<Map<string, PickLineCoverage>> {
  const lines = await tx.workshopTaskLineItem.findMany({
    where: {
      tenant_id: tenantId,
      type: WorkshopLineItemType.PART,
      catalog_item_id: { not: null },
      part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
      workshop_task: {
        tenant_id: tenantId,
        ...(includeDoneTasks
          ? {}
          : { status: { not: WorkshopTaskStatus.DONE } }),
        workshop_order_id: { in: orderIds },
        workshop_order: { site_id: siteId },
      },
    },
    select: {
      ...pickLineSelect(tenantId),
      workshop_task: { select: { workshop_order_id: true } },
    },
    orderBy: { id: 'asc' },
  });
  const coverage = new Map<string, PickLineCoverage>();
  if (lines.length === 0) return coverage;
  const stock = await sumFreeStock(tx, tenantId, siteId, [
    ...new Set(lines.map((line) => line.catalog_item_id as string)),
  ]);
  const taken = new Map<string, Decimal>();
  for (const line of lines) {
    const catalogItemId = line.catalog_item_id as string;
    const key = `${line.workshop_task.workshop_order_id}:${catalogItemId}`;
    const used = taken.get(key) ?? new Decimal(0);
    const free = (stock.get(catalogItemId) ?? new Decimal(0)).sub(used);
    const { remaining, covered, ordered, fromStock, shortage } = coverPickLine(
      line,
      free,
    );
    taken.set(key, used.add(fromStock));
    coverage.set(line.id, {
      orderId: line.workshop_task.workshop_order_id,
      remaining,
      covered,
      shortage,
      ordered: ordered.quantity,
    });
  }
  return coverage;
}

export type PickAvailabilityLocation = {
  id: string;
  code: string;
  name: string;
  parentName: string | null;
};

export type PickAvailabilityLine = {
  workshopTaskLineItemId: string;
  remaining: string;
  shortage: string;
  /** Open reservation quantity not yet staged. */
  reserved: string;
  /** Free stock of the article at the active site's bins. */
  available: string;
  /** Quantity bound to an open requisition or purchase order; not pickable until released (AUT-2762). */
  ordered: string;
  /** Part of `ordered` that "Aus Lager nehmen" can release: slices not yet received or staged. */
  releasable: string;
  /** Part of `ordered` not ordered yet: only requisitioned or on a draft purchase order (AUT-4112). */
  requested: string;
  /** Sent purchase order of the ordered quantity; null while nothing has been sent. */
  purchaseOrder: {
    id: string;
    number: string;
    expectedDeliveryDate: string | null;
  } | null;
  /** Source bin: the open reservation's bin, else the best bin with free stock. */
  location: PickAvailabilityLocation | null;
  /** AUT-4086: bins the line can be picked from; those with a planned quantity first. */
  bins: PickAvailabilityBin[];
};

export type PickAvailabilityBin = PickAvailabilityLocation & {
  planned: string;
  available: string;
};

type OnHandSlice = CoverableLine['parts_reservations'][number];

const openBinSlices = (onHand: readonly OnHandSlice[]) =>
  onHand.flatMap((reservation) =>
    reservation.status === PartsReservationStatus.OPEN &&
    reservation.location_id
      ? [
          {
            locationId: reservation.location_id,
            quantity: reservation.quantity.sub(reservation.quantity_received),
          },
        ]
      : [],
  );

/**
 * Read-only Fehlmenge per catalog part line still waiting to be picked: what neither an open reservation nor free
 * stock at the active site's bins covers. Mirrors what `reserveMissingPickQuantities` would do at pick time.
 */
export async function calculatePickAvailability(
  tx: Prisma.TransactionClient | PrismaService,
  tenantId: string,
  siteId: string,
  orderId: string,
): Promise<PickAvailabilityLine[] | null> {
  const order = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: { id: true },
  });
  if (!order) {
    return null;
  }
  const lines = await tx.workshopTaskLineItem.findMany({
    where: {
      tenant_id: tenantId,
      type: WorkshopLineItemType.PART,
      catalog_item_id: { not: null },
      part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
      workshop_task: { tenant_id: tenantId, workshop_order_id: orderId },
    },
    select: pickLineSelect(tenantId),
    orderBy: { id: 'asc' },
  });
  const freeByItem = new Map<string, Decimal>();
  const totalByItem = new Map<string, Decimal>();
  const freeBinsByItem = new Map<string, Map<string, Decimal>>();
  const binsByLine = new Map<string, PickBinPlan[]>();
  const firstBinByItem = new Map<string, string | null>();
  const result: PickAvailabilityLine[] = [];
  const locationIdByLine = new Map<string, string | null>();
  for (const line of lines) {
    const catalogItemId = line.catalog_item_id as string;
    if (!freeByItem.has(catalogItemId)) {
      const stocks = await findReservableStocks(
        tx,
        tenantId,
        siteId,
        catalogItemId,
      );
      const total = stocks.reduce(
        (sum, stock) => sum.add(stock.available),
        new Decimal(0),
      );
      freeByItem.set(catalogItemId, total);
      totalByItem.set(catalogItemId, total);
      freeBinsByItem.set(
        catalogItemId,
        new Map(stocks.map((stock) => [stock.location_id, stock.available])),
      );
      firstBinByItem.set(catalogItemId, stocks[0]?.location_id ?? null);
    }
    const free = freeByItem.get(catalogItemId) as Decimal;
    const { onHand, remaining, covered, ordered, fromStock, shortage } =
      coverPickLine(line, free);
    freeByItem.set(catalogItemId, free.sub(fromStock));
    binsByLine.set(
      line.id,
      planLineBins(
        openBinSlices(onHand),
        freeBinsByItem.get(catalogItemId) as Map<string, Decimal>,
        Decimal.min(
          covered.add(fromStock),
          Decimal.max(remaining.sub(ordered.quantity), 0),
        ),
      ),
    );
    locationIdByLine.set(
      line.id,
      onHand.find(
        (reservation) =>
          reservation.location_id &&
          reservation.status === PartsReservationStatus.OPEN,
      )?.location_id ??
        firstBinByItem.get(catalogItemId) ??
        null,
    );
    result.push({
      workshopTaskLineItemId: line.id,
      remaining: remaining.toString(),
      shortage: shortage.toString(),
      reserved: covered.toString(),
      available: (totalByItem.get(catalogItemId) as Decimal).toString(),
      ordered: ordered.quantity.toString(),
      releasable: ordered.releasable.toString(),
      requested: ordered.requested.toString(),
      purchaseOrder: ordered.purchaseOrder,
      location: null,
      bins: [],
    });
  }
  const locations = await loadAvailabilityLocations(tx, tenantId, siteId, [
    ...locationIdByLine.values(),
    ...[...binsByLine.values()].flat().map((bin) => bin.locationId),
  ]);
  for (const entry of result) {
    const locationId = locationIdByLine.get(entry.workshopTaskLineItemId);
    entry.location = (locationId && locations.get(locationId)) || null;
    entry.bins = (binsByLine.get(entry.workshopTaskLineItemId) ?? []).flatMap(
      (bin) => {
        const location = locations.get(bin.locationId);
        return location
          ? [
              {
                ...location,
                planned: bin.planned.toString(),
                available: bin.available.toString(),
              },
            ]
          : [];
      },
    );
  }
  return result;
}

async function loadAvailabilityLocations(
  tx: Prisma.TransactionClient | PrismaService,
  tenantId: string,
  siteId: string,
  ids: ReadonlyArray<string | null>,
): Promise<Map<string, PickAvailabilityLocation>> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (unique.length === 0) {
    return new Map();
  }
  const rows = await tx.storageLocation.findMany({
    where: { id: { in: unique }, tenant_id: tenantId, site_id: siteId },
    select: {
      id: true,
      code: true,
      name: true,
      parent: { select: { name: true } },
    },
  });
  return new Map(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        code: row.code,
        name: row.name,
        parentName: row.parent?.name ?? null,
      },
    ]),
  );
}
