import { ConflictException } from '@nestjs/common';
import {
  DiscountType,
  PartsReservationStatus,
  Prisma,
  SalesOrderStatus,
  WorkshopEstimateStatus,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { lineNetBeforeGlobalDiscount } from '../invoices/invoice-snapshot-v2.js';
import { assertLinesNotBilled } from '../workshop/workshop-billed-line.guard.js';
import { determineReceivedReservationStatus } from './purchase-receipt.helpers.js';
import { PURCHASE_ERROR_CODES } from './purchase.constants.js';
import {
  movedDiscount,
  needsPriceChoice,
  replacementLinePrices,
  shareOfQuantity,
  splitFlatDiscount,
  type LinePrice,
  type PriceDecision,
} from './purchase-replacement.rules.js';
import type {
  LineValues,
  SalesLineValues,
  UndoSnapshot,
} from './purchase-replacement.snapshot.js';

import Decimal = Prisma.Decimal;
import {
  proposeCoreLines,
  syncLinkedCoreLines,
} from '../workshop/workshop-core-lines.js';
import { replaceCoreLines } from './purchase-replacement.core-lines.js';
import {
  proposeSalesCoreCharges,
  RESET_CORE_INPUTS,
  syncSalesCoreLines,
} from '../sales/helpers/sales-core-lines.js';
import { writeSalesOrderTotalFromLines } from '../sales/helpers/sales-order-update.helpers.js';
import {
  lockOrderForStock,
  releaseOrderReservations,
  syncOrderReservations,
} from '../sales/helpers/sales-order-reservation.helpers.js';

export const DEMAND_ITEM_INCLUDE = {
  parts_reservation: {
    include: {
      workshop_task_line_item: {
        include: {
          workshop_task: {
            select: {
              id: true,
              workshop_order_id: true,
              workshop_order: { select: { order_number: true } },
            },
          },
        },
      },
    },
  },
  sales_order_item: {
    include: {
      picks: true,
      sales_order: {
        select: {
          id: true,
          status: true,
          order_number: true,
          total_amount: true,
        },
      },
    },
  },
} satisfies Prisma.PurchaseOrderItemInclude;

export type DemandItem = Prisma.PurchaseOrderItemGetPayload<{
  include: typeof DEMAND_ITEM_INCLUDE;
}>;

type Reservation = NonNullable<DemandItem['parts_reservation']>;
type WorkshopLine = Reservation['workshop_task_line_item'];
type SalesLine = NonNullable<DemandItem['sales_order_item']>;

/** A replacement order line as it was just created. */
export type NewPartLine = {
  orderLineId: string;
  quantity: Decimal;
  article: { id: string; sku: string; name: string; retail_price: Decimal };
};

export type DemandParams = {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
  snapshot: UndoSnapshot;
  parts: readonly NewPartLine[];
  decision?: PriceDecision;
};

type ReplacedLine = { item: DemandItem; units: Decimal; sku: string };

export async function isEstimateApproved(
  db: Prisma.TransactionClient,
  tenantId: string,
  workshopOrderId: string,
): Promise<boolean> {
  const approved = await db.workshopEstimateVersion.findFirst({
    where: {
      tenant_id: tenantId,
      status: WorkshopEstimateStatus.APPROVED,
      estimate: { workshop_order_id: workshopOrderId },
    },
    select: { id: true },
  });
  return approved !== null;
}

/** Units of a job reservation that still wait for the supplier and can move to the new part. */
function movableReserved(item: DemandItem, units: Decimal): Decimal {
  const reservation = item.parts_reservation;
  if (!reservation || reservation.detached_at) return new Decimal(0);
  if (
    reservation.status !== PartsReservationStatus.OPEN &&
    reservation.status !== PartsReservationStatus.ORDERED
  ) {
    return new Decimal(0);
  }
  return Decimal.min(
    units,
    reservation.quantity.sub(reservation.quantity_received),
  );
}

/** Units of a counter line not yet picked from stock. */
function movableSales(line: SalesLine, units: Decimal): Decimal {
  const picked = line.picks.reduce(
    (sum, pick) => sum.add(pick.quantity).sub(pick.released_quantity),
    new Decimal(0),
  );
  return Decimal.min(units, line.quantity.sub(picked));
}

function lineValues(line: WorkshopLine): LineValues {
  return {
    catalog_item_id: line.catalog_item_id,
    item_no: line.item_no,
    description: line.description,
    quantity: line.quantity.toString(),
    unit_price: line.unit_price.toString(),
    gross_unit_price: line.gross_unit_price?.toString() ?? null,
    part_execution_status: line.part_execution_status,
    replaces_item_no: line.replaces_item_no,
    replacement_list_price: line.replacement_list_price?.toString() ?? null,
    line_discount_type: line.line_discount_type,
    line_discount_value: line.line_discount_value?.toString() ?? null,
  };
}

type LineDiscount = {
  line_discount_type: DiscountType;
  line_discount_value: Decimal;
};

/** A flat discount belongs to the units it was given on (AUT-3889); a percentage applies to every part. */
function flatDiscount(line: WorkshopLine): Decimal {
  return line.line_discount_type === DiscountType.FLAT_AMOUNT
    ? (line.line_discount_value ?? new Decimal(0))
    : new Decimal(0);
}

function discountColumns(value: Decimal): LineDiscount {
  return {
    line_discount_type: value.gt(0)
      ? DiscountType.FLAT_AMOUNT
      : DiscountType.PERCENTAGE,
    line_discount_value: value,
  };
}

/**
 * The discount of each new job line when flat discounts move with the replaced units. Empty when the new lines
 * just copy the source line: it has a percentage, or no unit brought a flat discount.
 */
function movedDiscounts(
  source: WorkshopLine,
  shares: readonly ReservedShare[],
  lineAmounts: Decimal[],
): LineDiscount[] {
  const percentage =
    source.line_discount_type !== DiscountType.FLAT_AMOUNT &&
    source.line_discount_value?.gt(0);
  const pool = shares.reduce((sum, { reservation, moved }) => {
    const line = reservation.workshop_task_line_item;
    return sum.add(movedDiscount(flatDiscount(line), moved, line.quantity));
  }, new Decimal(0));
  if (percentage || pool.isZero()) return [];
  return splitFlatDiscount(pool, lineAmounts).map(discountColumns);
}

function priceChoiceRequired(oldTotal: Decimal, parts: DemandParams['parts']) {
  const newTotal = parts.reduce(
    (sum, part) => sum.add(part.article.retail_price.mul(part.quantity)),
    new Decimal(0),
  );
  return new ConflictException({
    code: PURCHASE_ERROR_CODES.PURCHASE_REPLACEMENT_PRICE_CHOICE_REQUIRED,
    message: 'The new part costs more. Choose the customer price.',
    oldPrice: oldTotal.toFixed(2),
    newPrice: newTotal.toFixed(2),
  });
}

function pricesFor(
  params: DemandParams,
  input: {
    agreedTotal: Decimal;
    quantities: Decimal[];
    approved: boolean;
    oldUnitPrice: Decimal;
  },
): LinePrice[] {
  const priceInput = {
    agreedTotal: input.agreedTotal,
    parts: params.parts.map((part, index) => ({
      quantity: input.quantities[index],
      listPrice: part.article.retail_price,
    })),
    approved: input.approved,
    decision: params.decision,
  };
  if (needsPriceChoice(priceInput)) {
    throw priceChoiceRequired(input.agreedTotal, params.parts);
  }
  return replacementLinePrices(priceInput, input.oldUnitPrice);
}

async function bumpTaskVersion(
  tx: Prisma.TransactionClient,
  tenantId: string,
  taskId: string,
) {
  await tx.workshopTask.updateMany({
    where: { id: taskId, tenant_id: tenantId },
    data: { line_items_version: { increment: 1 } },
  });
}

/** Takes `moved` units off a job line that stays; a line left empty is cancelled. */
async function shrinkWorkshopLine(
  params: DemandParams,
  line: WorkshopLine,
  moved: Decimal,
) {
  const emptied = moved.gte(line.quantity);
  const quantity = emptied ? line.quantity : line.quantity.sub(moved);
  const discount = flatDiscount(line);
  const [kept] = splitFlatDiscount(
    discount.sub(movedDiscount(discount, moved, line.quantity)),
    [quantity.mul(line.unit_price)],
  );
  await params.tx.workshopTaskLineItem.updateMany({
    where: { id: line.id, tenant_id: params.tenantId },
    data: {
      quantity,
      ...(emptied && {
        part_execution_status: WorkshopPartLineExecutionStatus.CANCELLED,
      }),
      // A cancelled line keeps what it had; it is not billed.
      ...(!emptied && discount.gt(0) && discountColumns(kept)),
    },
  });
  params.snapshot.workshopLines.push({
    id: line.id,
    before: lineValues(line),
    after: {
      catalog_item_id: line.catalog_item_id,
      quantity: quantity.toString(),
    },
  });
}

/** Takes `moved` units off a reservation that stays on its order line. */
async function shrinkReservation(
  params: DemandParams,
  reservation: Reservation,
  moved: Decimal,
) {
  const quantity = reservation.quantity.sub(moved);
  const emptied = quantity.lte(0);
  await params.tx.partsReservation.updateMany({
    where: { id: reservation.id, tenant_id: params.tenantId },
    data: emptied
      ? {
          quantity: new Decimal(0),
          status: PartsReservationStatus.CANCELLED,
          detached_at: new Date(),
        }
      : {
          quantity,
          status: determineReceivedReservationStatus(
            quantity,
            reservation.quantity_received,
          ),
        },
  });
  snapshotReservation(params.snapshot, reservation, Decimal.max(quantity, 0));
}

function snapshotReservation(
  snapshot: UndoSnapshot,
  reservation: Reservation,
  after: Decimal,
) {
  snapshot.reservations.push({
    id: reservation.id,
    after: after.toString(),
    before: {
      quantity: reservation.quantity.toString(),
      status: reservation.status,
      purchase_order_item_id: reservation.purchase_order_item_id,
      detached: reservation.detached_at !== null,
    },
  });
}

async function createReservation(
  params: DemandParams,
  input: {
    lineId: string;
    orderLineId: string;
    quantity: Decimal;
    source: Reservation;
  },
) {
  const created = await params.tx.partsReservation.create({
    data: {
      tenant_id: params.tenantId,
      workshop_task_line_item_id: input.lineId,
      purchase_order_item_id: input.orderLineId,
      quantity: input.quantity,
      kind: input.source.kind,
      status: PartsReservationStatus.ORDERED,
    },
    select: { id: true },
  });
  params.snapshot.createdReservationIds.push(created.id);
}

/** A new job line for a new part, next to the line it replaces. */
async function createWorkshopLine(
  params: DemandParams,
  source: WorkshopLine,
  input: {
    part: NewPartLine;
    quantity: Decimal;
    price: LinePrice;
    replaces: string;
    discount?: LineDiscount;
  },
): Promise<string> {
  const { part, price } = input;
  const created = await params.tx.workshopTaskLineItem.create({
    data: {
      tenant_id: params.tenantId,
      workshop_task_id: source.workshop_task_id,
      type: source.type,
      part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
      item_no: part.article.sku,
      description: part.article.name,
      quantity: input.quantity,
      unit_price: price.unitPrice,
      gross_unit_price: price.changed ? null : source.gross_unit_price,
      tax_rate: source.tax_rate,
      tax_reason: source.tax_reason,
      catalog_item_id: part.article.id,
      cost_bearer: source.cost_bearer,
      customer_share_pct: source.customer_share_pct,
      line_discount_type: source.line_discount_type,
      line_discount_value: source.line_discount_value,
      ...input.discount,
      replaces_item_no: input.replaces,
      replacement_list_price: price.listPrice,
    },
    select: { id: true },
  });
  // Undo deletes the new line; its core charge goes with it (cascade).
  await proposeCoreLines(params.tx, {
    tenantId: params.tenantId,
    lineIds: [created.id],
  });
  params.snapshot.createdWorkshopLineIds.push(created.id);
  params.snapshot.createdLines.push({
    id: created.id,
    after: {
      catalog_item_id: part.article.id,
      quantity: input.quantity.toString(),
    },
  });
  return created.id;
}

/** The job line itself becomes the new part (all its units move). */
async function retargetWorkshopLine(
  params: DemandParams,
  line: WorkshopLine,
  input: {
    part: NewPartLine;
    quantity: Decimal;
    price: LinePrice;
    replaces: string;
    discount?: LineDiscount;
  },
) {
  const { part, price } = input;
  await params.tx.workshopTaskLineItem.updateMany({
    where: { id: line.id, tenant_id: params.tenantId },
    data: {
      catalog_item_id: part.article.id,
      item_no: part.article.sku,
      description: part.article.name,
      quantity: input.quantity,
      unit_price: price.unitPrice,
      ...(price.changed && { gross_unit_price: null }),
      ...input.discount,
      replaces_item_no: input.replaces,
      replacement_list_price: price.listPrice,
    },
  });
  const coreLines = await replaceCoreLines(params.tx, params.tenantId, line.id);
  params.snapshot.workshopLines.push({
    id: line.id,
    before: {
      ...lineValues(line),
      line_kind: line.line_kind,
      core_value_net: line.core_value_net?.toString() ?? null,
    },
    coreLines,
    after: {
      catalog_item_id: part.article.id,
      quantity: input.quantity.toString(),
    },
  });
}

type ReservedShare = {
  line: ReplacedLine;
  reservation: Reservation;
  moved: Decimal;
};

/** Moves the job reservation of the first share to the new parts; the job line names them. */
async function moveToNewParts(
  params: DemandParams,
  shares: readonly ReservedShare[],
  agreedTotal: Decimal,
) {
  const [{ line, reservation, moved }] = shares;
  const source = reservation.workshop_task_line_item;
  const orderId = source.workshop_task.workshop_order_id;
  const quantities = params.parts.map((part) =>
    shareOfQuantity(part.quantity, moved, line.units),
  );
  const prices = pricesFor(params, {
    agreedTotal,
    quantities,
    approved: await isEstimateApproved(params.tx, params.tenantId, orderId),
    oldUnitPrice: source.unit_price,
  });
  const discounts = movedDiscounts(
    source,
    shares,
    quantities.map((quantity, i) => quantity.mul(prices[i].unitPrice)),
  );
  const wholeLine = moved.gte(source.quantity);
  const wholeReservation = moved.gte(reservation.quantity);
  if (!wholeReservation) await shrinkReservation(params, reservation, moved);
  if (!wholeLine) await shrinkWorkshopLine(params, source, moved);

  for (const [index, part] of params.parts.entries()) {
    const takesLine = wholeLine && index === 0;
    const values = {
      part,
      quantity: quantities[index],
      price: prices[index],
      replaces: line.sku,
      discount: discounts[index],
    };
    await reserveNewPart(params, {
      reservation,
      orderLineId: part.orderLineId,
      quantity: quantities[index],
      lineId: await jobLineFor(params, source, values, takesLine),
      keepsReservation: wholeReservation && takesLine,
      releasesReservation: wholeReservation && index === 0,
    });
  }
}

/** The job line of one new part: the old one retargeted, or a new one next to it. */
async function jobLineFor(
  params: DemandParams,
  source: Reservation['workshop_task_line_item'],
  values: Parameters<typeof retargetWorkshopLine>[2],
  takesLine: boolean,
): Promise<string> {
  if (!takesLine) return createWorkshopLine(params, source, values);
  await retargetWorkshopLine(params, source, values);
  return source.id;
}

/** Reserves one new part: on the old reservation when the job line stays the same, else on a new one. */
async function reserveNewPart(
  params: DemandParams,
  target: {
    reservation: Reservation;
    lineId: string;
    orderLineId: string;
    quantity: Decimal;
    keepsReservation: boolean;
    /** The first new part takes over everything the old reservation held. */
    releasesReservation: boolean;
  },
): Promise<void> {
  const { reservation, lineId, orderLineId, quantity } = target;
  if (target.keepsReservation) {
    await params.tx.partsReservation.updateMany({
      where: { id: reservation.id, tenant_id: params.tenantId },
      data: { purchase_order_item_id: orderLineId, quantity },
    });
    snapshotReservation(params.snapshot, reservation, quantity);
    return;
  }
  if (target.releasesReservation) {
    await shrinkReservation(params, reservation, reservation.quantity);
  }
  await createReservation(params, {
    lineId,
    orderLineId,
    quantity,
    source: reservation,
  });
}

/** One new part cannot be promised to a job and to a counter order at once. */
export function assertOneKindOfDemand(lines: readonly ReplacedLine[]): void {
  const job = lines.some((l) => movableReserved(l.item, l.units).gt(0));
  if (job && lines.some((l) => movableCounterLine(l) !== null)) {
    throw new ConflictException({
      code: PURCHASE_ERROR_CODES.PURCHASE_REPLACEMENT_SEVERAL_JOBS,
      message: 'The replaced lines belong to a job and to a counter order.',
    });
  }
}

/**
 * Job demand of the replaced lines. Several old lines for one job (A and B become C) end up as one line: the first
 * one carries the new part and the agreed value of all, the others give up their units. Lines of two different
 * jobs cannot share one new part.
 */
export async function moveWorkshopDemand(
  params: DemandParams,
  lines: readonly ReplacedLine[],
): Promise<void> {
  const shares: ReservedShare[] = lines.flatMap((line) => {
    const reservation = line.item.parts_reservation;
    const moved = movableReserved(line.item, line.units);
    return reservation && moved.gt(0) ? [{ line, reservation, moved }] : [];
  });
  if (shares.length === 0) return;

  const sources = shares.map((s) => s.reservation.workshop_task_line_item);
  const jobs = new Set(sources.map((s) => s.workshop_task.workshop_order_id));
  if (jobs.size > 1) {
    throw new ConflictException({
      code: PURCHASE_ERROR_CODES.PURCHASE_REPLACEMENT_SEVERAL_JOBS,
      message: 'The replaced lines belong to different workshop orders.',
    });
  }
  await assertLinesNotBilled(
    params.tx,
    params.tenantId,
    sources.map((source) => source.id),
  );

  const agreedTotal = shares.reduce(
    (sum, s) =>
      sum.add(s.reservation.workshop_task_line_item.unit_price.mul(s.moved)),
    new Decimal(0),
  );
  const [, ...absorbed] = shares;
  await moveToNewParts(params, shares, agreedTotal);
  for (const share of absorbed) {
    await shrinkReservation(params, share.reservation, share.moved);
    await shrinkWorkshopLine(
      params,
      share.reservation.workshop_task_line_item,
      share.moved,
    );
  }
  for (const taskId of new Set(sources.map((s) => s.workshop_task_id))) {
    // A part line that gave up units takes its core charge with it.
    await syncLinkedCoreLines(params.tx, params.tenantId, taskId);
    await bumpTaskVersion(params.tx, params.tenantId, taskId);
  }
}

function salesValues(line: SalesLine): SalesLineValues {
  return {
    catalog_item_id: line.catalog_item_id,
    description: line.description,
    quantity: line.quantity.toString(),
    unit_price: line.unit_price.toString(),
    total: line.total.toString(),
    line_discount_value: line.line_discount_value?.toString() ?? null,
    replaces_item_no: line.replaces_item_no,
    replacement_list_price: line.replacement_list_price?.toString() ?? null,
    // AUT-4908: the core inputs the undo has to bring back.
    ...(line.line_kind
      ? {
          line_kind: line.line_kind,
          core_charge_unit_net: line.core_charge_unit_net?.toString() ?? null,
          core_charge_removed: line.core_charge_removed,
        }
      : {}),
    ...(line.deposit_unit_net
      ? { deposit_unit_net: line.deposit_unit_net.toString() }
      : {}),
    ...(line.returned_core_quantity
      ? { returned_core_quantity: line.returned_core_quantity.toString() }
      : {}),
  };
}

function salesTotal(
  line: SalesLine,
  quantity: Decimal,
  unitPrice: Decimal,
  discount: Decimal | null,
): Decimal {
  return lineNetBeforeGlobalDiscount({
    quantity,
    unitPrice,
    lineDiscountType: line.line_discount_type,
    lineDiscountValue: discount,
  });
}

/** A flat line discount belongs to the units it was given on; a percentage applies to every part. */
function discountShare(line: SalesLine, quantity: Decimal): Decimal | null {
  const value = line.line_discount_value;
  if (value === null || line.line_discount_type !== 'FLAT_AMOUNT') return value;
  return value.mul(quantity).div(line.quantity).toDecimalPlaces(2);
}

async function updateSalesLine(
  params: DemandParams,
  line: SalesLine,
  data: Prisma.SalesOrderItemUncheckedUpdateManyInput & {
    quantity: Decimal;
  },
  catalogItemId: string | null,
) {
  await params.tx.salesOrderItem.updateMany({
    where: { id: line.id, tenant_id: params.tenantId },
    data,
  });
  params.snapshot.salesLines.push({
    id: line.id,
    before: salesValues(line),
    after: {
      catalog_item_id: catalogItemId,
      quantity: data.quantity.toString(),
    },
  });
}

type SoldLine = NonNullable<DemandItem['sales_order_item']>;

const CLOSED_SALES: ReadonlySet<SalesOrderStatus> = new Set([
  SalesOrderStatus.INVOICED,
  SalesOrderStatus.CANCELLED,
  SalesOrderStatus.COMPLETED,
  SalesOrderStatus.DELIVERED,
]);

/** The counter line the replaced units are sold on, with how many of them move; null when none do. */
function movableCounterLine({ item, units }: ReplacedLine) {
  const source = item.sales_order_item;
  if (!source || item.sales_cancel_decision !== null) return null;
  if (CLOSED_SALES.has(source.sales_order.status)) return null;
  const moved = movableSales(source, units);
  return moved.gt(0) ? { source, moved } : null;
}

/** Keeps the units that are not replaced on the old counter line; returns what that line still costs. */
async function keepRestOnLine(
  params: DemandParams,
  source: SoldLine,
  moved: Decimal,
): Promise<Decimal> {
  if (moved.gte(source.quantity)) return new Decimal(0);
  const quantity = source.quantity.sub(moved);
  const discount = discountShare(source, quantity);
  const total = salesTotal(source, quantity, source.unit_price, discount);
  await updateSalesLine(
    params,
    source,
    { quantity, total, line_discount_value: discount },
    source.catalog_item_id,
  );
  return total;
}

/** Sells one new part: on the old counter line when it moves completely, else on a line next to it. */
async function sellNewPart(
  params: DemandParams,
  source: SoldLine,
  sale: {
    part: NewPartLine;
    quantity: Decimal;
    price: ReturnType<typeof pricesFor>[number];
    moved: Decimal;
    replaces: string;
    takesLine: boolean;
  },
): Promise<{ id: string; total: Decimal }> {
  const { part, quantity, price } = sale;
  const discount = price.unitPrice.isZero()
    ? null
    : discountShare(source, sale.moved);
  const total = salesTotal(source, quantity, price.unitPrice, discount);
  const data = {
    catalog_item_id: part.article.id,
    description: part.article.name,
    quantity,
    unit_price: price.unitPrice,
    total,
    line_discount_value: discount,
    replaces_item_no: sale.replaces,
    replacement_list_price: price.listPrice,
  };
  if (sale.takesLine) {
    // AUT-4908: nothing said about the old article's core holds for the new one.
    await updateSalesLine(
      params,
      source,
      { ...data, ...RESET_CORE_INPUTS },
      part.article.id,
    );
    return { id: source.id, total };
  }
  const created = await params.tx.salesOrderItem.create({
    data: {
      ...data,
      tenant_id: params.tenantId,
      sales_order_id: source.sales_order.id,
      tax_rate: source.tax_rate,
      position: source.position,
      line_discount_type: discount === null ? null : source.line_discount_type,
    },
    select: { id: true },
  });
  params.snapshot.createdSalesLineIds.push(created.id);
  params.snapshot.createdLines.push({
    id: created.id,
    after: { catalog_item_id: part.article.id, quantity: quantity.toString() },
  });
  return { id: created.id, total };
}

/** The counter line as it is now that its order is locked: a handover may have finished meanwhile (AUT-4530). */
async function readLockedCounterLine(params: DemandParams, line: ReplacedLine) {
  const fresh = await params.tx.salesOrderItem.findFirst({
    // By the line itself: the supplier line may already have lost its link.
    where: {
      id: line.item.sales_order_item!.id,
      tenant_id: params.tenantId,
    },
    ...DEMAND_ITEM_INCLUDE.sales_order_item,
  });
  return movableCounterLine({
    ...line,
    item: { ...line.item, sales_order_item: fresh },
  });
}

/** AUT-4908: the deposit of the old article goes, the new one gets its own. */
async function replaceSalesCoreLines(
  { tx, tenantId }: DemandParams,
  orderId: string,
  soldIds: readonly string[],
): Promise<void> {
  await proposeSalesCoreCharges(tx, tenantId, soldIds);
  if (await syncSalesCoreLines(tx, { tenantId, orderId })) {
    await writeSalesOrderTotalFromLines(tx, { id: orderId, tenantId });
  }
}

/** Counter line: the new parts are sold on it (or next to it when only part of its units are replaced). */
async function moveSalesLine(params: DemandParams, line: ReplacedLine) {
  const planned = movableCounterLine(line);
  if (!planned) return;
  await lockOrderForStock(
    params.tx,
    params.tenantId,
    planned.source.sales_order.id,
    params.parts.map((part) => part.article.id),
  );
  const movable = await readLockedCounterLine(params, line);
  // Closed meanwhile: the new part is ordered for stock and the customer order stays as it is.
  if (!movable) return;
  const { source, moved } = movable;
  const order = source.sales_order;
  // AUT-3363: the old article is freed before its line changes.
  await releaseOrderReservations(params.tx, params.tenantId, order.id);
  const quantities = params.parts.map((part) =>
    shareOfQuantity(part.quantity, moved, line.units),
  );
  const prices = pricesFor(params, {
    agreedTotal: source.unit_price.mul(moved),
    quantities,
    approved: order.status !== SalesOrderStatus.DRAFT,
    oldUnitPrice: source.unit_price,
  });
  let total = order.total_amount
    .sub(source.total)
    .add(await keepRestOnLine(params, source, moved));

  const soldIds: string[] = [];
  for (const [index, part] of params.parts.entries()) {
    const sold = await sellNewPart(params, source, {
      part,
      quantity: quantities[index],
      price: prices[index],
      moved,
      replaces: line.sku,
      takesLine: index === 0 && moved.gte(source.quantity),
    });
    total = total.add(sold.total);
    soldIds.push(sold.id);
    // The receipt sets the goods aside for the counter line that now sells them.
    await params.tx.purchaseOrderItem.updateMany({
      where: { id: part.orderLineId, tenant_id: params.tenantId },
      data: { sales_order_id: order.id, sales_order_item_id: sold.id },
    });
  }

  params.snapshot.salesOrderIds.push(order.id);
  await params.tx.salesOrder.updateMany({
    where: { id: order.id, tenant_id: params.tenantId },
    data: { total_amount: total },
  });
  await replaceSalesCoreLines(params, order.id, soldIds);
  await syncOrderReservations(params.tx, {
    tenantId: params.tenantId,
    siteId: params.siteId,
    orderId: order.id,
  });
}

export async function moveCounterDemand(
  params: DemandParams,
  lines: readonly ReplacedLine[],
): Promise<void> {
  const linked = lines.filter((line) => line.item.sales_order_item);
  const orders = new Set(
    linked.map((line) => line.item.sales_order_item!.sales_order.id),
  );
  if (orders.size === 0) return;
  if (linked.length > 1) {
    throw new ConflictException({
      code: PURCHASE_ERROR_CODES.PURCHASE_REPLACEMENT_SEVERAL_JOBS,
      message: 'The replaced lines belong to different counter order lines.',
    });
  }
  await moveSalesLine(params, linked[0]);
}
