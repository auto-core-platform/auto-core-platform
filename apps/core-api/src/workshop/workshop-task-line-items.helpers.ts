import {
  BadRequestException,
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { lockReservationsForRelease } from '../purchase/purchase-lock.helpers.js';
import { dropDetachedDraftLines } from '../purchase/part-cancellation/part-cancellation.draft-lines.js';
import { randomUUID } from 'node:crypto';
import {
  DiscountType,
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { recordStandardFeeDismissals } from '../standard-fee/standard-fee.sync.js';
import {
  resolveLineTaxRate,
  type LineTaxContext,
} from '../invoices/line-tax-rate.js';
import { convertGrossUnitPriceToNet } from '../invoices/invoice-snapshot-v2.js';
import {
  isActiveSlice,
  type ReservationSliceState,
} from '../parts-requisition/parts-requisition.helpers.js';
import type { ReplaceWorkshopTaskLineItemsDto } from './dto/replace-workshop-task-line-items.dto.js';
import { lineItemCreatedAt } from './workshop-line-item-order.js';
import { customerSharePctFor } from './workshop-cost-bearer.helpers.js';
import type { NewPartLine } from './workshop-line-reservation.helpers.js';
import {
  partExecutionStatusForNewLine,
  resolveWorkshopLineItemType,
} from './workshop-line-item-type.helpers.js';
import type { PricedSubmittedLine } from './workshop-line-pricing.js';
import type { DeductionColumns } from './workshop-deduction-line.js';
import { auditChosenLaborTimes } from './workshop-labor-time-audit.js';
import {
  changesDiscount,
  lineDiscountColumns,
  newLineDiscountColumns,
} from './workshop-line-discount.js';

export interface DeleteLineItemsContext {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
  taskId: string;
  returnLocationId?: string;
  releaseReservation?: (
    reservationId: string,
    options: { returnLocationId?: string },
    tx: Prisma.TransactionClient,
  ) => Promise<void> | Promise<unknown>;
}

export interface LineReservationSummary {
  id?: string;
  workshop_task_line_item_id: string;
  quantity?: Prisma.Decimal | number | string;
  quantity_consumed: Prisma.Decimal | number | string;
  quantity_returned?: Prisma.Decimal | number | string;
  quantity_staged?: Prisma.Decimal | number | string;
  quantity_received?: Prisma.Decimal | number | string;
  kind?: PartsReservationKind;
  status?: PartsReservationStatus;
}

export interface UpdateTaskLineItemsContext {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
  taskId: string;
}

export type LineReservationRecord = {
  workshop_task_line_item_id: string;
  quantity_consumed: Prisma.Decimal | number | string;
  quantity_staged: Prisma.Decimal | number | string;
};

export type SubmittedLineItem =
  ReplaceWorkshopTaskLineItemsDto['items'][number];
export type ExistingLineItemToUpdate = SubmittedLineItem & { id: string };

export async function validateLaborOperationIds(
  prisma: Prisma.TransactionClient | PrismaService,
  tenantId: string,
  items: ReplaceWorkshopTaskLineItemsDto['items'],
): Promise<void> {
  const laborOperationIds = [
    ...new Set(
      items.map((i) => i.laborOperationId).filter((id): id is string => !!id),
    ),
  ];

  if (laborOperationIds.length === 0) {
    return;
  }

  const foundCount = await prisma.laborOperation.count({
    where: {
      id: { in: laborOperationIds },
      tenant_id: tenantId,
    },
  });

  if (foundCount !== laborOperationIds.length) {
    throw new BadRequestException(
      'Invalid laborOperationId: one or more labor operations were not found within this tenant scope',
    );
  }
}

export async function validateCatalogItemIds(
  prisma: Prisma.TransactionClient | PrismaService,
  tenantId: string,
  items: ReplaceWorkshopTaskLineItemsDto['items'],
): Promise<void> {
  const catalogItemIds = [
    ...new Set(
      items
        .filter((i) => !i.id && i.type === WorkshopLineItemType.PART)
        .map((i) => i.catalogItemId)
        .filter((id): id is string => !!id),
    ),
  ];

  if (catalogItemIds.length === 0) {
    return;
  }

  const foundCount = await prisma.catalogItem.count({
    where: {
      id: { in: catalogItemIds },
      tenant_id: tenantId,
    },
  });

  if (foundCount !== catalogItemIds.length) {
    throw new BadRequestException({
      code: 'WORKSHOP_INVALID_CATALOG_ITEM',
      message:
        'Invalid catalogItemId: one or more stock items were not found within this tenant scope',
    });
  }
}

export interface IncrementTaskLineItemsVersionParams {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
  taskId: string;
  expectedLineItemsVersion: number;
}

export async function incrementTaskLineItemsVersion(
  params: IncrementTaskLineItemsVersionParams,
): Promise<void> {
  const { tx, tenantId, siteId, taskId, expectedLineItemsVersion } = params;
  const versionUpdate = await tx.workshopTask.updateMany({
    where: {
      id: taskId,
      tenant_id: tenantId,
      workshop_order: { site_id: siteId },
      line_items_version: expectedLineItemsVersion,
    },
    data: { line_items_version: { increment: 1 } },
  });
  if (versionUpdate.count !== 1) {
    throw new ConflictException({
      code: 'WORKSHOP_LINE_ITEMS_VERSION_CONFLICT',
      message: 'Workshop task line items changed; please reload and retry',
    });
  }
}

export interface ValidateSubmittedLineItemIdsParams {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
  taskId: string;
  dto: ReplaceWorkshopTaskLineItemsDto;
}

export async function validateSubmittedLineItemIds(
  params: ValidateSubmittedLineItemIdsParams,
) {
  const { tx, tenantId, siteId, taskId, dto } = params;
  const existingItems =
    (await tx.workshopTaskLineItem.findMany({
      where: {
        tenant_id: tenantId,
        workshop_task_id: taskId,
        workshop_task: { workshop_order: { site_id: siteId } },
      },
      select: {
        id: true,
        type: true,
        quantity: true,
        unit_price: true,
        gross_unit_price: true,
        tax_rate: true,
        part_execution_status: true,
        catalog_item_id: true,
        item_no: true,
        line_discount_type: true,
        line_discount_value: true,
        price_source: true,
        priced_at: true,
        description: true,
        standard_fee_auto: true,
        standard_fee_id: true,
        deduction_reason: true,
        line_kind: true,
        linked_line_id: true,
      },
    })) ?? [];

  const existingIds = new Set(existingItems.map((item) => item.id));
  const resolved = resolveClientKeys(dto, existingIds);
  const submittedIds = resolved.items
    .map((item) => item.id)
    .filter((id): id is string => id !== undefined);
  if (submittedIds.some((id) => !existingIds.has(id))) {
    throw new UnprocessableEntityException(
      'One or more line-item IDs were not found for this task',
    );
  }

  return { submittedIds, existingItems, dto: resolved };
}

/** AUT-4068: once a save has created a new line, its caller key is its id, so it is updated from then on. */
function resolveClientKeys(
  dto: ReplaceWorkshopTaskLineItemsDto,
  existingIds: ReadonlySet<string>,
): ReplaceWorkshopTaskLineItemsDto {
  const items = dto.items.map((item) =>
    !item.id && item.clientKey && existingIds.has(item.clientKey)
      ? { ...item, id: item.clientKey }
      : item,
  );
  const keys = items.flatMap((item) => item.id ?? item.clientKey ?? []);
  if (new Set(keys).size !== keys.length) {
    throw new UnprocessableEntityException(
      'Duplicate line-item IDs are not allowed',
    );
  }
  return { ...dto, items };
}

function buildConsumedQuantitiesMap(
  reservationHistory: LineReservationSummary[],
): Map<string, Prisma.Decimal> {
  const consumedQuantities = new Map<string, Prisma.Decimal>();
  for (const reservation of reservationHistory) {
    const current =
      consumedQuantities.get(reservation.workshop_task_line_item_id) ??
      new Prisma.Decimal(0);
    consumedQuantities.set(
      reservation.workshop_task_line_item_id,
      current.add(new Prisma.Decimal(reservation.quantity_consumed)),
    );
  }
  return consumedQuantities;
}

/** Drops submitted and stored cancelled lines so a replace leaves them untouched. */
export function withoutCancelledLineItems<
  E extends {
    id: string;
    part_execution_status: WorkshopPartLineExecutionStatus | null;
  },
>(existingItems: E[], dto: ReplaceWorkshopTaskLineItemsDto) {
  const cancelledIds = new Set(
    existingItems
      .filter(
        (item) =>
          item.part_execution_status ===
          WorkshopPartLineExecutionStatus.CANCELLED,
      )
      .map((item) => item.id),
  );
  const items = dto.items.filter(
    (item) => !item.id || !cancelledIds.has(item.id),
  );
  return {
    existingItems: existingItems.filter((item) => !cancelledIds.has(item.id)),
    submittedIds: items
      .map((item) => item.id)
      .filter((id): id is string => id !== undefined),
    dto: { ...dto, items },
  };
}

/** The DTO allows 0 so a cancelled line can pass; every other line needs a real quantity. */
export function assertSubmittedQuantitiesPositive(
  dto: ReplaceWorkshopTaskLineItemsDto,
): void {
  if (dto.items.some((item) => item.qty < 0.001)) {
    throw new BadRequestException('qty must not be less than 0.001');
  }
}

/** The DTO lets an existing line pass without a number; only a line stored that way may keep it empty. */
export function assertEmptyItemNoUnchanged(
  existingItems: Array<{ id: string; item_no: string }>,
  dto: ReplaceWorkshopTaskLineItemsDto,
): void {
  const storedWithout = new Set(
    existingItems.filter((item) => item.item_no === '').map((item) => item.id),
  );
  const refused = dto.items.findIndex(
    (item) => item.itemNo === '' && !storedWithout.has(item.id ?? ''),
  );
  if (refused >= 0) {
    throw new BadRequestException([
      `items.${refused}.itemNo should not be empty`,
    ]);
  }
}

export function classifyDeletedLineItems(
  existingItems: Array<{
    id: string;
    part_execution_status: WorkshopPartLineExecutionStatus | null;
  }>,
  submittedIds: string[],
  reservationHistory: LineReservationSummary[] = [],
) {
  const deletedIds = existingItems
    .map((item) => item.id)
    .filter((id) => !submittedIds.includes(id));

  const reservedLineIds = new Set(
    reservationHistory.map(
      (reservation) => reservation.workshop_task_line_item_id,
    ),
  );
  const consumedQuantities = buildConsumedQuantitiesMap(reservationHistory);
  const isConsumed = (id: string) =>
    consumedQuantities.get(id)?.greaterThan(0) ?? false;
  const hasOperationalHistory = (id: string) => reservedLineIds.has(id);

  return {
    deletedIds,
    hardDeleteIds: deletedIds.filter(
      (id) => !hasOperationalHistory(id) && !isConsumed(id),
    ),
    cancelIds: deletedIds.filter(
      (id) => hasOperationalHistory(id) && !isConsumed(id),
    ),
    consumedIds: deletedIds.filter(isConsumed),
  };
}

export async function findLineReservationHistory(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  existingItems: Array<{ id: string }>,
) {
  const lineIds = existingItems.map((item) => item.id);
  if (lineIds.length === 0) {
    return [];
  }

  return tx.partsReservation.findMany({
    where: {
      tenant_id: tenantId,
      workshop_task_line_item_id: { in: lineIds },
      workshop_task_line_item: {
        workshop_task: { workshop_order: { site_id: siteId } },
      },
    },
    select: {
      id: true,
      workshop_task_line_item_id: true,
      quantity: true,
      quantity_consumed: true,
      quantity_returned: true,
      quantity_staged: true,
      quantity_received: true,
      kind: true,
      status: true,
    },
  });
}

/**
 * Quantity of OPEN ON_HAND reservations that is not staged yet: the stock only sits booked and is given back when the
 * line shrinks or goes away, so it never blocks an edit (AUT-2038).
 */
function calculateReleasableOpenQuantity(
  lineReservations: LineReservationSummary[],
): Prisma.Decimal {
  return lineReservations.reduce((sum, reservation) => {
    if (
      reservation.kind !== PartsReservationKind.ON_HAND ||
      reservation.status !== PartsReservationStatus.OPEN ||
      reservation.quantity === undefined
    ) {
      return sum;
    }
    const open = new Prisma.Decimal(reservation.quantity).sub(
      new Prisma.Decimal(reservation.quantity_received ?? 0),
    );
    return open.gt(0) ? sum.add(open) : sum;
  }, new Prisma.Decimal(0));
}

export function calculateLineActiveCommitment(
  lineReservations: LineReservationSummary[],
  activeStatuses: Set<PartsReservationStatus>,
): Prisma.Decimal {
  return lineReservations.reduce((sum, reservation) => {
    if (!reservation.status || !activeStatuses.has(reservation.status)) {
      return sum;
    }

    const remaining = new Prisma.Decimal(reservation.quantity ?? 0)
      .sub(new Prisma.Decimal(reservation.quantity_consumed))
      .sub(new Prisma.Decimal(reservation.quantity_returned ?? 0));
    if (remaining.isNegative()) {
      throw new ConflictException(
        `Parts reservation ${reservation.workshop_task_line_item_id} has invalid negative remaining demand`,
      );
    }
    return sum.add(remaining);
  }, new Prisma.Decimal(0));
}

const ACTIVE_RESERVATION_STATUSES = new Set<PartsReservationStatus>([
  PartsReservationStatus.OPEN,
  PartsReservationStatus.ORDERED,
  PartsReservationStatus.STAGED,
]);

function lineHasStagedParts(): ConflictException {
  return new ConflictException({
    code: 'WORKSHOP_LINE_HAS_STAGED_PARTS',
    message:
      'Workshop line quantity cannot be reduced below allocated or consumed demand',
  });
}

/** Staged or ordered quantity: what the line has to keep on top of the issued parts. */
function calculateBlockingCommitment(
  lineReservations: LineReservationSummary[],
): Prisma.Decimal {
  const activeCommitment = calculateLineActiveCommitment(
    lineReservations,
    ACTIVE_RESERVATION_STATUSES,
  );
  return activeCommitment.sub(
    Prisma.Decimal.min(
      calculateReleasableOpenQuantity(lineReservations),
      activeCommitment,
    ),
  );
}

function assertSingleLineDemand(
  lineId: string,
  requestedQuantity: Prisma.Decimal,
  reservationHistory: LineReservationSummary[],
  options?: { isDeleted?: boolean; returnLocationId?: string },
): void {
  const lineReservations = reservationHistory.filter(
    (reservation) => reservation.workshop_task_line_item_id === lineId,
  );
  const consumedQuantity = lineReservations.reduce(
    (sum, reservation) =>
      sum.add(new Prisma.Decimal(reservation.quantity_consumed)),
    new Prisma.Decimal(0),
  );
  if (requestedQuantity.lessThan(consumedQuantity)) {
    // Lowering the line cannot return issued parts while staged or ordered ones block it, so name those first.
    if (
      !options?.isDeleted &&
      calculateBlockingCommitment(lineReservations).gt(0)
    ) {
      throw lineHasStagedParts();
    }
    throw new ConflictException({
      code: 'WORKSHOP_LINE_CONSUMED_PARTS_MUST_BE_UNDONE',
      message:
        'Consumed parts must have their issue undone before reducing quantity or removing the line',
    });
  }
  if (
    options?.isDeleted &&
    options?.returnLocationId &&
    consumedQuantity.eq(0)
  ) {
    return;
  }
  const minimumQuantity = consumedQuantity.add(
    calculateBlockingCommitment(lineReservations),
  );

  if (requestedQuantity.lessThan(minimumQuantity)) {
    throw lineHasStagedParts();
  }
}

/** The demand check of a list save for one kept line (AUT-4827). */
export function assertLineDemand(
  lineId: string,
  quantity: Prisma.Decimal,
  reservationHistory: LineReservationSummary[],
): void {
  assertSingleLineDemand(lineId, quantity, reservationHistory);
}

export function assertLineQuantityDemand(
  existingItems: Array<{ id: string }>,
  dto: ReplaceWorkshopTaskLineItemsDto,
  reservationHistory: LineReservationSummary[],
): void {
  const submittedQuantities = new Map(
    dto.items
      .filter((item): item is typeof item & { id: string } => !!item.id)
      .map((item) => [item.id, new Prisma.Decimal(item.qty)]),
  );

  for (const line of existingItems) {
    const requestedQuantity =
      submittedQuantities.get(line.id) ?? new Prisma.Decimal(0);
    assertSingleLineDemand(line.id, requestedQuantity, reservationHistory, {
      isDeleted: !submittedQuantities.has(line.id),
      returnLocationId: dto.returnLocationId,
    });
  }
}

function isDeletedActiveReservation(
  reservation: LineReservationSummary,
  deletedSet: Set<string>,
): boolean {
  if (!reservation.id || !reservation.status) {
    return false;
  }
  if (!deletedSet.has(reservation.workshop_task_line_item_id)) {
    return false;
  }
  return isActiveSlice(reservation as ReservationSliceState);
}

export async function releaseDeletedLineReservations(
  ctx: DeleteLineItemsContext,
  deletedIds: string[],
  reservationHistory: LineReservationSummary[],
): Promise<LineReservationSummary[]> {
  const deletedSet = new Set(deletedIds);
  const activeReservations = reservationHistory.filter((reservation) =>
    isDeletedActiveReservation(reservation, deletedSet),
  );

  const release = ctx.releaseReservation;
  if (release) {
    await lockReservationsForRelease(
      ctx.tx,
      ctx.tenantId,
      activeReservations.flatMap((reservation) =>
        reservation.id
          ? [
              {
                id: reservation.id,
                workshop_task_line_item_id:
                  reservation.workshop_task_line_item_id,
                workshop_task_line_item: { workshop_task_id: ctx.taskId },
              },
            ]
          : [],
      ),
    );
    for (const reservation of activeReservations) {
      if (reservation.id) {
        await release(
          reservation.id,
          { returnLocationId: ctx.returnLocationId },
          ctx.tx,
        );
      }
    }
  }

  return activeReservations;
}

export async function executeLineDeletionsAndCancellations(
  ctx: DeleteLineItemsContext,
  hardDeleteIds: string[],
  cancelIds: string[],
): Promise<void> {
  if (hardDeleteIds.length > 0) {
    await ctx.tx.workshopTaskLineItem.deleteMany({
      where: {
        tenant_id: ctx.tenantId,
        workshop_task_id: ctx.taskId,
        id: { in: hardDeleteIds },
        workshop_task: { workshop_order: { site_id: ctx.siteId } },
      },
    });
  }
  if (cancelIds.length > 0) {
    await ctx.tx.workshopTaskLineItem.updateMany({
      where: {
        tenant_id: ctx.tenantId,
        workshop_task_id: ctx.taskId,
        id: { in: cancelIds },
        workshop_task: { workshop_order: { site_id: ctx.siteId } },
      },
      data: {
        part_execution_status: WorkshopPartLineExecutionStatus.CANCELLED,
      },
    });
  }
}

function assertConsumedLinesReleased(
  consumedIds: string[],
  activeReservationCount: number,
): void {
  if (consumedIds.length > 0 && activeReservationCount === 0) {
    throw new ConflictException(
      'Consumed line items must be released before removal',
    );
  }
}

export async function handleDeletedLineItems(
  ctx: DeleteLineItemsContext,
  existingItems: Array<{
    id: string;
    part_execution_status: WorkshopPartLineExecutionStatus | null;
    standard_fee_id?: string | null;
  }>,
  submittedIds: string[],
  reservationHistory: LineReservationSummary[] = [],
): Promise<void> {
  const { deletedIds, hardDeleteIds, cancelIds, consumedIds } =
    classifyDeletedLineItems(existingItems, submittedIds, reservationHistory);

  if (deletedIds.length === 0) {
    return;
  }

  const activeReservations = await releaseDeletedLineReservations(
    ctx,
    deletedIds,
    reservationHistory,
  );
  if (activeReservations.length > 0) {
    await dropDetachedDraftLines(ctx.tx, ctx.tenantId, {
      id: { in: deletedIds },
    });
  }

  assertConsumedLinesReleased(consumedIds, activeReservations.length);
  await recordStandardFeeDismissals(
    ctx.tx,
    ctx.tenantId,
    ctx.taskId,
    existingItems.filter((item) => hardDeleteIds.includes(item.id)),
  );

  await executeLineDeletionsAndCancellations(ctx, hardDeleteIds, cancelIds);
}

function toDecimalOrNull(
  value: number | string | Prisma.Decimal | null | undefined,
): Prisma.Decimal | null {
  return value != null ? new Prisma.Decimal(value) : null;
}

function workshopLinePrice(
  item: SubmittedLineItem,
  previousPrice?: Prisma.Decimal,
  tax?: LineTaxContext,
  storedRate?: Prisma.Decimal | null,
) {
  if (item.grossUnitPrice != null) {
    // The database recomputes the net price from the rate it stores for the line (AUT-4368).
    const ownRate = item.taxRate ?? storedRate;
    if (ownRate == null && !tax) {
      throw new Error('A gross price needs the VAT rate of the line');
    }
    const rate =
      ownRate == null
        ? resolveLineTaxRate(
            { type: resolveWorkshopLineItemType(item.type) },
            tax!,
          )
        : new Prisma.Decimal(ownRate);
    const gross = new Prisma.Decimal(item.grossUnitPrice);
    return {
      unit_price: convertGrossUnitPriceToNet(gross, rate),
      gross_unit_price: gross,
    };
  }
  const net = new Prisma.Decimal(item.unitPrice);
  return {
    unit_price: net,
    ...(item.grossUnitPrice === null ||
    (previousPrice && !net.eq(previousPrice))
      ? { gross_unit_price: null }
      : {}),
  };
}

type PickedStandardFee = {
  id: string;
  tax_rate: Prisma.Decimal;
  revenue_group: { name: string } | null;
};

type StoredLine = {
  id: string;
  type: WorkshopLineItemType;
  quantity: Prisma.Decimal;
  unit_price: Prisma.Decimal;
  gross_unit_price: Prisma.Decimal | null;
  tax_rate?: Prisma.Decimal | null;
  line_discount_type?: DiscountType | null;
  line_discount_value?: Prisma.Decimal | null;
};

function keepsStoredPrice(line: StoredLine, item: SubmittedLineItem): boolean {
  const { grossUnitPrice } = item;
  // Without any rate the net price cannot be worked back: compare the gross price itself.
  if (grossUnitPrice != null && (item.taxRate ?? line.tax_rate) == null) {
    return !!line.gross_unit_price?.equals(grossUnitPrice);
  }
  const price = workshopLinePrice(item, undefined, undefined, line.tax_rate);
  if (!line.unit_price.equals(price.unit_price.toDecimalPlaces(2)))
    return false;
  if (price.gross_unit_price == null || line.gross_unit_price == null)
    return true;
  return line.gross_unit_price.equals(price.gross_unit_price);
}

function isRepricedOrRemoved(
  line: StoredLine,
  item: SubmittedLineItem | undefined,
): boolean {
  if (!item) return true;
  if (!line.quantity.equals(item.qty) || !keepsStoredPrice(line, item))
    return true;
  if (changesDiscount(line, item)) return true;
  return item.taxRate !== undefined && !line.tax_rate?.equals(item.taxRate);
}

/** Stored part lines that the submitted list would remove, or change in quantity, price or VAT rate (AUT-4393). */
export function repricedOrRemovedPartLineIds(
  existingItems: StoredLine[],
  items: ReplaceWorkshopTaskLineItemsDto['items'],
): string[] {
  const submitted = new Map(items.map((item) => [item.id, item]));
  return existingItems
    .filter((line) => line.type === WorkshopLineItemType.PART)
    .filter((line) => isRepricedOrRemoved(line, submitted.get(line.id)))
    .map((line) => line.id);
}

/** AUT-4070: automatic fee lines the user changed by hand stop following their trigger. */
export async function markTouchedStandardFeeLines(
  tx: Prisma.TransactionClient,
  tenantId: string,
  existingItems: Array<
    StoredLine & { description: string; standard_fee_auto: boolean }
  >,
  items: ReplaceWorkshopTaskLineItemsDto['items'],
): Promise<void> {
  const submitted = new Map(items.map((item) => [item.id, item]));
  const touched = existingItems.filter((line) => {
    const item = submitted.get(line.id);
    return (
      line.standard_fee_auto &&
      !!item &&
      (isRepricedOrRemoved(line, item) || item.description !== line.description)
    );
  });
  if (touched.length === 0) return;
  await tx.workshopTaskLineItem.updateMany({
    where: {
      tenant_id: tenantId,
      id: { in: touched.map((line) => line.id) },
    },
    data: { standard_fee_auto: false },
  });
}

/** AUT-4070: a fee picked from the search takes its VAT rate and revenue group from the fee. */
async function loadPickedStandardFees(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string | undefined,
  items: ReplaceWorkshopTaskLineItemsDto['items'],
) {
  const ids = [...new Set(items.flatMap((item) => item.standardFeeId ?? []))];
  if (ids.length === 0) return new Map<string, PickedStandardFee>();
  const fees = await tx.standardFee.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: ids },
      is_active: true,
      ...(siteId ? { legal_entity: { sites: { some: { id: siteId } } } } : {}),
    },
    select: {
      id: true,
      tax_rate: true,
      revenue_group: { select: { name: true } },
    },
  });
  if (fees.length !== ids.length) {
    throw new BadRequestException(
      'Invalid standardFeeId: the standard fee is not available',
    );
  }
  return new Map(fees.map((fee) => [fee.id, fee]));
}

function standardFeeFields(
  item: SubmittedLineItem,
  fee: PickedStandardFee | undefined,
) {
  return fee
    ? {
        standard_fee_id: fee.id,
        revenue_group_name: fee.revenue_group?.name ?? null,
        ...(item.taxRate === undefined ? { tax_rate: fee.tax_rate } : {}),
      }
    : {};
}

/** AUT-4368: only what was sent is written; a new line without a rate is prefilled by the database. */
function lineTaxFields(item: SubmittedLineItem) {
  const reason = item.taxReason?.trim() || null;
  return {
    ...(item.taxRate === undefined
      ? {}
      : { tax_rate: new Prisma.Decimal(item.taxRate) }),
    ...(item.taxRate !== undefined && item.taxRate !== 0
      ? { tax_reason: null }
      : item.taxReason === undefined
        ? {}
        : { tax_reason: reason }),
  };
}

/** AUT-4775: a copied line keeps the free mark; a price or a fee never carries it. */
function newLineFreeColumns(
  item: PricedSubmittedLine,
  lineType: WorkshopLineItemType,
): { free_of_charge?: true } {
  const free =
    item.isFreeOfCharge &&
    item.unitPrice === 0 &&
    lineType !== WorkshopLineItemType.FEE;
  return free ? { free_of_charge: true } : {};
}

export function buildNewTaskLineItemRecord(
  tenantId: string,
  taskId: string,
  item: PricedSubmittedLine,
  createdAt?: Date,
  tax?: LineTaxContext,
  fee?: PickedStandardFee,
): Prisma.WorkshopTaskLineItemCreateManyInput {
  const lineType = resolveWorkshopLineItemType(item.type);
  const isLabor = lineType === WorkshopLineItemType.LABOR;
  const catalogItemId =
    lineType === WorkshopLineItemType.PART
      ? (item.catalogItemId ?? null)
      : null;
  return {
    id: item.id ?? item.clientKey ?? randomUUID(),
    ...(createdAt ? { createdAt } : {}),
    tenant_id: tenantId,
    workshop_task_id: taskId,
    type: lineType,
    catalog_item_id: catalogItemId,
    part_execution_status: partExecutionStatusForNewLine(
      lineType,
      catalogItemId,
    ),
    item_no: item.itemNo,
    description: item.description,
    quantity: new Prisma.Decimal(item.qty),
    ...workshopLinePrice(item, undefined, tax),
    ...newLineDiscountColumns(item),
    ...item.reason,
    ...lineTaxFields(item),
    ...standardFeeFields(item, fee),
    ...item.deduction,
    labor_operation_id: isLabor ? (item.laborOperationId ?? null) : null,
    standard_aw: isLabor ? toDecimalOrNull(item.standardAw) : null,
    standard_time_source: isLabor ? (item.standardTimeSource ?? null) : null,
    ...(isLabor && item.isFixedPrice ? { is_fixed_price: true } : {}),
    ...newLineFreeColumns(item, lineType),
    actual_hours: isLabor ? toDecimalOrNull(item.actualHours) : null,
    internal_cost_rate: isLabor ? toDecimalOrNull(item.internalCostRate) : null,
    cost_bearer: item.costBearer ?? null,
    customer_share_pct: customerSharePctFor(
      item.costBearer,
      item.customerSharePct,
    ),
  };
}

/**
 * AUT-4413: a caller without the cost right never reads an operation's internal cost, so a new labor line without
 * a rate takes it here.
 */
async function withOperationCostRates(
  tx: Prisma.TransactionClient,
  tenantId: string,
  items: ReplaceWorkshopTaskLineItemsDto['items'],
): Promise<ReplaceWorkshopTaskLineItemsDto['items']> {
  const unrated = items.filter(
    (item) =>
      resolveWorkshopLineItemType(item.type) === WorkshopLineItemType.LABOR &&
      item.internalCostRate == null &&
      item.laborOperationId,
  );
  if (unrated.length === 0) return items;
  const operations = await tx.laborOperation.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: unrated.map((item) => item.laborOperationId!) },
    },
    select: { id: true, internal_cost: true },
  });
  const costs = new Map(operations.map((row) => [row.id, row.internal_cost]));
  return items.map((item) => {
    const cost = unrated.includes(item)
      ? costs.get(item.laborOperationId!)
      : null;
    return cost == null ? item : { ...item, internalCostRate: Number(cost) };
  });
}

export async function createNewTaskLineItems(
  tx: Prisma.TransactionClient,
  tenantId: string,
  taskId: string,
  items: ReplaceWorkshopTaskLineItemsDto['items'],
  tax?: LineTaxContext,
  siteId?: string,
): Promise<NewPartLine[]> {
  const newItems = items.filter((item) => !item.id);
  if (newItems.length === 0) {
    return [];
  }

  const batchStart = new Date();
  const ratedItems = await withOperationCostRates(tx, tenantId, newItems);
  const fees = await loadPickedStandardFees(tx, tenantId, siteId, newItems);
  const records = ratedItems.map((item, index) =>
    buildNewTaskLineItemRecord(
      tenantId,
      taskId,
      item,
      lineItemCreatedAt(batchStart, index),
      tax,
      item.standardFeeId ? fees.get(item.standardFeeId) : undefined,
    ),
  );
  await tx.workshopTaskLineItem.createMany({ data: records });
  await auditChosenLaborTimes(tx, tenantId, newItems, records);
  return records.map((record) => ({
    id: record.id as string,
    type: record.type,
    catalog_item_id: record.catalog_item_id ?? null,
    quantity: record.quantity as Prisma.Decimal,
    part_execution_status: record.part_execution_status ?? null,
  }));
}

export async function fetchPartLineReservations(
  tx: Prisma.TransactionClient,
  tenantId: string,
  partLineIds: string[],
): Promise<LineReservationRecord[]> {
  if (partLineIds.length === 0) {
    return [];
  }
  return tx.partsReservation.findMany({
    where: {
      tenant_id: tenantId,
      workshop_task_line_item_id: { in: partLineIds },
    },
    select: {
      workshop_task_line_item_id: true,
      quantity_consumed: true,
      quantity_staged: true,
    },
  });
}

export function groupReservationsByLine(
  reservations: LineReservationRecord[],
): Map<string, LineReservationRecord[]> {
  const reservationsByLine = new Map<string, LineReservationRecord[]>();
  for (const reservation of reservations) {
    const list =
      reservationsByLine.get(reservation.workshop_task_line_item_id) ?? [];
    list.push(reservation);
    reservationsByLine.set(reservation.workshop_task_line_item_id, list);
  }
  return reservationsByLine;
}

export function computePartItemExecutionStatus(
  requestedQty: Prisma.Decimal | number | string,
  lineReservations: LineReservationRecord[],
): WorkshopPartLineExecutionStatus {
  const consumed = lineReservations.reduce(
    (sum, reservation) =>
      sum.add(new Prisma.Decimal(reservation.quantity_consumed)),
    new Prisma.Decimal(0),
  );
  if (consumed.gte(new Prisma.Decimal(requestedQty))) {
    return WorkshopPartLineExecutionStatus.CONSUMED;
  }
  const staged = lineReservations.reduce(
    (sum, reservation) =>
      sum.add(new Prisma.Decimal(reservation.quantity_staged)),
    new Prisma.Decimal(0),
  );
  // A raised quantity leaves a rest to pick, so the line is open again (AUT-4076).
  if (staged.gt(0) && consumed.add(staged).gte(requestedQty)) {
    return WorkshopPartLineExecutionStatus.STAGED;
  }
  return WorkshopPartLineExecutionStatus.PENDING_PICK;
}

export function derivePartExecutionStatusMap(
  existingItems: ExistingLineItemToUpdate[],
  reservationsByLine: Map<string, LineReservationRecord[]>,
  catalogItemIdByLineId: ReadonlyMap<string, string | null>,
): Map<string, WorkshopPartLineExecutionStatus> {
  const partExecutionStatusById = new Map<
    string,
    WorkshopPartLineExecutionStatus
  >();
  for (const item of existingItems) {
    if (item.type !== WorkshopLineItemType.PART) {
      continue;
    }
    if (!catalogItemIdByLineId.get(item.id)) {
      continue;
    }
    const lineReservations = reservationsByLine.get(item.id) ?? [];
    partExecutionStatusById.set(
      item.id,
      computePartItemExecutionStatus(item.qty, lineReservations),
    );
  }
  return partExecutionStatusById;
}

function assignCostBearerLineFields(
  data: Prisma.WorkshopTaskLineItemUncheckedUpdateManyInput,
  item: ExistingLineItemToUpdate,
): void {
  if (item.costBearer === undefined) {
    return;
  }
  data.cost_bearer = item.costBearer;
  data.customer_share_pct = customerSharePctFor(
    item.costBearer,
    item.customerSharePct,
  );
}

function assignLaborLineFields(
  data: Prisma.WorkshopTaskLineItemUncheckedUpdateManyInput,
  item: ExistingLineItemToUpdate,
): void {
  if (item.actualHours != null) {
    data.actual_hours = new Prisma.Decimal(item.actualHours);
  }
  if (item.standardAw != null) {
    data.standard_aw = new Prisma.Decimal(item.standardAw);
  }
  if (item.internalCostRate != null) {
    data.internal_cost_rate = new Prisma.Decimal(item.internalCostRate);
  }
  if (item.laborOperationId !== undefined) {
    data.labor_operation_id = item.laborOperationId;
  }
  if (item.isFixedPrice !== undefined) {
    data.is_fixed_price = item.isFixedPrice;
  }
}

export function buildExistingLineItemUpdateData(
  item: ExistingLineItemToUpdate & { deduction?: DeductionColumns },
  partStatus?: WorkshopPartLineExecutionStatus,
  previousPrice?: Prisma.Decimal,
  tax?: LineTaxContext,
): Prisma.WorkshopTaskLineItemUncheckedUpdateManyInput {
  const data: Prisma.WorkshopTaskLineItemUncheckedUpdateManyInput = {
    description: item.description,
    quantity: new Prisma.Decimal(item.qty),
    ...workshopLinePrice(item, previousPrice, tax),
    ...lineDiscountColumns(item),
    ...lineTaxFields(item),
    ...item.deduction,
  };
  assignLaborLineFields(data, item);
  assignCostBearerLineFields(data, item);
  if (item.type === WorkshopLineItemType.PART && partStatus) {
    data.part_execution_status = partStatus;
  }
  return data;
}

export async function executeExistingLineItemUpdates(
  ctx: UpdateTaskLineItemsContext,
  existingItems: ExistingLineItemToUpdate[],
  partExecutionStatusById: Map<string, WorkshopPartLineExecutionStatus>,
  previousPrices?: ReadonlyMap<string, Prisma.Decimal>,
  tax?: LineTaxContext,
): Promise<void> {
  await Promise.all(
    existingItems.map((item) =>
      ctx.tx.workshopTaskLineItem.updateMany({
        where: {
          id: item.id,
          tenant_id: ctx.tenantId,
          workshop_task_id: ctx.taskId,
          workshop_task: { workshop_order: { site_id: ctx.siteId } },
        },
        data: buildExistingLineItemUpdateData(
          item,
          partExecutionStatusById.get(item.id),
          previousPrices?.get(item.id),
          tax,
        ),
      }),
    ),
  );
}

export async function updateExistingTaskLineItems(
  ctx: UpdateTaskLineItemsContext,
  items: ReplaceWorkshopTaskLineItemsDto['items'],
  previousPrices?: ReadonlyMap<string, Prisma.Decimal>,
  tax?: LineTaxContext,
): Promise<void> {
  const existingItemsToUpdate = items.filter(
    (item): item is ExistingLineItemToUpdate => Boolean(item.id),
  );
  if (existingItemsToUpdate.length === 0) {
    return;
  }

  const partLineIds = existingItemsToUpdate
    .filter((item) => item.type === WorkshopLineItemType.PART)
    .map((item) => item.id);

  const reservations = await fetchPartLineReservations(
    ctx.tx,
    ctx.tenantId,
    partLineIds,
  );
  const reservationsByLine = groupReservationsByLine(reservations);
  const catalogRows =
    partLineIds.length > 0
      ? await ctx.tx.workshopTaskLineItem.findMany({
          where: {
            id: { in: partLineIds },
            tenant_id: ctx.tenantId,
            workshop_task_id: ctx.taskId,
          },
          select: { id: true, catalog_item_id: true },
        })
      : [];
  const catalogItemIdByLineId = new Map(
    catalogRows.map((row) => [row.id, row.catalog_item_id] as const),
  );
  const partExecutionStatusById = derivePartExecutionStatusMap(
    existingItemsToUpdate,
    reservationsByLine,
    catalogItemIdByLineId,
  );

  await executeExistingLineItemUpdates(
    ctx,
    existingItemsToUpdate,
    partExecutionStatusById,
    previousPrices,
    tax,
  );
}

export function computeFieldNameText(fieldName: unknown): string {
  if (typeof fieldName === 'string') {
    return fieldName;
  }
  if (Array.isArray(fieldName)) {
    return fieldName
      .filter((part): part is string => typeof part === 'string')
      .join(',');
  }
  return '';
}

export function handleTaskLineItemsError(error: unknown): never {
  const fieldName =
    error instanceof Prisma.PrismaClientKnownRequestError
      ? error.meta?.field_name
      : undefined;
  const fieldNameText = computeFieldNameText(fieldName);

  // AUT-4068: a client key that is already the id of a line elsewhere.
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002' &&
    error.meta?.modelName === 'WorkshopTaskLineItem'
  ) {
    throw new UnprocessableEntityException(
      'Duplicate line-item IDs are not allowed',
    );
  }

  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2003' &&
    fieldNameText.includes('labor_operation_id')
  ) {
    throw new BadRequestException(
      'Invalid laborOperationId: referenced labor operation was not found',
    );
  }
  throw error;
}
