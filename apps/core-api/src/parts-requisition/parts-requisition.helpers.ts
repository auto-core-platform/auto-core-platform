import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  PartsReservationStatus,
  PartsRequisitionStatus,
  Prisma,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';

const ZERO = new Prisma.Decimal(0);

export const NOT_A_CATALOG_LINE_CODE = 'NOT_A_CATALOG_LINE';

/**
 * Returns the catalog item of a part line on the active site. A free-text line has none and cannot be reserved.
 * The message names the line, not the site, so agents do not switch sites. The code also leads the message, because
 * an MCP tool error carries only the message text.
 */
export function requireCatalogItemId(line: {
  catalog_item_id: string | null;
}): string {
  if (!line.catalog_item_id) {
    throw new UnprocessableEntityException({
      code: NOT_A_CATALOG_LINE_CODE,
      message: `${NOT_A_CATALOG_LINE_CODE}: Workshop task line is not a catalog-backed part line. Only catalog-backed part lines can be reserved.`,
    });
  }
  return line.catalog_item_id;
}

const ACTIVE_SLICE_STATUSES = new Set<PartsReservationStatus>([
  PartsReservationStatus.OPEN,
  PartsReservationStatus.ORDERED,
  PartsReservationStatus.STAGED,
]);

const SENT_SLICE_STATUSES = new Set<PartsReservationStatus>([
  PartsReservationStatus.ORDERED,
  PartsReservationStatus.STAGED,
]);

export type ReservationSliceState = {
  status: PartsReservationStatus;
  quantity: Prisma.Decimal | number | string;
  quantity_consumed: Prisma.Decimal | number | string;
  quantity_returned: Prisma.Decimal | number | string;
  quantity_staged: Prisma.Decimal | number | string;
};

export type StagedConsumptionSlice = ReservationSliceState & {
  id: string;
};

export type TaskPartsGateLineState = {
  catalog_item_id: string | null;
  part_execution_status: WorkshopPartLineExecutionStatus | null;
};

export type TaskPartsGateState = {
  lines: ReadonlyArray<TaskPartsGateLineState>;
  reservations: ReadonlyArray<ReservationSliceState>;
};

/** A mechanic's free-text part request nobody has linked to a catalog article yet (AUT-1483, AUT-2506). */
export function isOpenPartRequestLine(line: TaskPartsGateLineState): boolean {
  return (
    !line.catalog_item_id &&
    line.part_execution_status === WorkshopPartLineExecutionStatus.REQUESTED
  );
}

export function isPartLineBlockingCompletion(
  line: TaskPartsGateLineState,
): boolean {
  if (isOpenPartRequestLine(line)) {
    return true;
  }
  if (!line.catalog_item_id) {
    return false;
  }
  return (
    line.part_execution_status ===
      WorkshopPartLineExecutionStatus.PENDING_PICK ||
    line.part_execution_status === WorkshopPartLineExecutionStatus.STAGED
  );
}

export function getRemainingCommitment(
  slice: Pick<
    ReservationSliceState,
    'quantity' | 'quantity_consumed' | 'quantity_returned'
  >,
): Prisma.Decimal {
  const remaining = new Prisma.Decimal(slice.quantity)
    .sub(slice.quantity_consumed)
    .sub(slice.quantity_returned);
  return remaining.gt(ZERO) ? remaining : ZERO;
}

/**
 * Status of a slice after stock was issued from the tote or an issue was taken back (AUT-4077). A slice with
 * quantity that was never staged waits for it again (on the purchase order or for the pick), so it stays pickable.
 */
export function sliceStatusAfterIssueChange(
  slice: Omit<ReservationSliceState, 'status'> & {
    purchase_order_item_id?: string | null;
    detached_at?: Date | null;
  },
): PartsReservationStatus {
  const staged = new Prisma.Decimal(slice.quantity_staged);
  if (getRemainingCommitment(slice).gt(staged)) {
    return slice.purchase_order_item_id && !slice.detached_at
      ? PartsReservationStatus.ORDERED
      : PartsReservationStatus.OPEN;
  }
  return staged.gt(ZERO)
    ? PartsReservationStatus.STAGED
    : PartsReservationStatus.FULFILLED;
}

/** Whether staged plus issued quantity of all slices covers the line, so nothing is left to pick. */
export function isLineQuantityCovered(
  lineQuantity: Prisma.Decimal,
  slices: ReadonlyArray<
    Pick<ReservationSliceState, 'quantity_consumed' | 'quantity_staged'>
  >,
): boolean {
  return slices
    .reduce(
      (sum, slice) =>
        sum.add(slice.quantity_consumed).add(slice.quantity_staged),
      ZERO,
    )
    .gte(lineQuantity);
}

export function allocateStagedConsumption(
  slices: readonly StagedConsumptionSlice[],
  requestedQuantity: Prisma.Decimal | number | string,
): Array<{ reservationId: string; quantity: string }> {
  let remaining = new Prisma.Decimal(requestedQuantity);
  const allocations: Array<{ reservationId: string; quantity: string }> = [];

  for (const slice of slices) {
    if (
      remaining.lte(ZERO) ||
      slice.status === PartsReservationStatus.CANCELLED
    ) {
      break;
    }

    const available = new Prisma.Decimal(slice.quantity_staged);
    if (available.lte(ZERO)) {
      continue;
    }

    const quantity = Prisma.Decimal.min(remaining, available);
    allocations.push({
      reservationId: slice.id,
      quantity: quantity.toString(),
    });
    remaining = remaining.sub(quantity);
  }

  if (remaining.gt(ZERO)) {
    throw new ConflictException(
      'Requested quantity exceeds staged reservation quantity.',
    );
  }

  return allocations;
}

export function isTaskBlockedByParts(state: TaskPartsGateState): boolean {
  return (
    state.lines.some(isPartLineBlockingCompletion) ||
    state.reservations.some(isActiveSlice) ||
    state.reservations.some((reservation) =>
      new Prisma.Decimal(reservation.quantity_staged).gt(ZERO),
    )
  );
}

export type BlockingPartLineInput = TaskPartsGateLineState & {
  id: string;
};

export type BlockingPartReservationInput = ReservationSliceState & {
  workshop_task_line_item_id: string;
};

/**
 * Ids of the part lines that keep `isTaskBlockedByParts` true: lines still waiting for pick or staging, open
 * free-text part requests, and lines with an active or staged reservation. Same rules as the gate, so the hint and the 409 never disagree.
 */
export function listBlockingPartLineIds(
  lines: ReadonlyArray<BlockingPartLineInput>,
  reservations: ReadonlyArray<BlockingPartReservationInput>,
): Set<string> {
  const ids = new Set<string>();
  for (const line of lines) {
    if (isPartLineBlockingCompletion(line)) {
      ids.add(line.id);
    }
  }
  for (const reservation of reservations) {
    if (
      isActiveSlice(reservation) ||
      new Prisma.Decimal(reservation.quantity_staged).gt(ZERO)
    ) {
      ids.add(reservation.workshop_task_line_item_id);
    }
  }
  return ids;
}

export function isActiveSlice(slice: ReservationSliceState): boolean {
  if (!ACTIVE_SLICE_STATUSES.has(slice.status)) {
    return false;
  }

  return (
    getRemainingCommitment(slice).gt(ZERO) ||
    new Prisma.Decimal(slice.quantity_staged).gt(ZERO)
  );
}

export function deriveRequisitionStatus(
  slices: readonly ReservationSliceState[],
): PartsRequisitionStatus {
  if (slices.length === 0) {
    return PartsRequisitionStatus.DRAFT;
  }

  if (
    slices.every((slice) => slice.status === PartsReservationStatus.CANCELLED)
  ) {
    return PartsRequisitionStatus.CANCELLED;
  }

  const hasFulfilled = slices.some(
    (slice) => slice.status === PartsReservationStatus.FULFILLED,
  );
  const hasActive = slices.some((slice) => isActiveSlice(slice));

  if (hasActive) {
    const hasSentSlice = slices.some((slice) =>
      SENT_SLICE_STATUSES.has(slice.status),
    );
    return hasFulfilled || hasSentSlice
      ? PartsRequisitionStatus.ORDERED
      : PartsRequisitionStatus.DRAFT;
  }

  return hasFulfilled
    ? PartsRequisitionStatus.COMPLETED
    : PartsRequisitionStatus.DRAFT;
}

export async function recomputeRequisitionStatus(
  tx: Prisma.TransactionClient,
  tenantId: string,
  requisitionId: string,
): Promise<void> {
  const requisition = await tx.partsRequisition.findFirst({
    where: { id: requisitionId, tenant_id: tenantId },
    select: { status: true },
  });
  if (
    !requisition ||
    requisition.status === PartsRequisitionStatus.CANCELLED ||
    requisition.status === PartsRequisitionStatus.COMPLETED
  ) {
    return;
  }

  const slices = await tx.partsReservation.findMany({
    where: {
      tenant_id: tenantId,
      requisition_line: { tenant_id: tenantId, requisition_id: requisitionId },
    },
    select: {
      status: true,
      quantity: true,
      quantity_consumed: true,
      quantity_returned: true,
      quantity_staged: true,
    },
    orderBy: { id: 'asc' },
  });

  const nextStatus = deriveRequisitionStatus(slices);
  if (nextStatus === requisition.status) {
    return;
  }

  const updated = await tx.partsRequisition.updateMany({
    where: {
      id: requisitionId,
      tenant_id: tenantId,
      status: requisition.status,
    },
    data: { status: nextStatus },
  });
  if (updated.count === 0) {
    throw new ConflictException(
      'Parts requisition status changed concurrently. Please refresh and try again.',
    );
  }
}
