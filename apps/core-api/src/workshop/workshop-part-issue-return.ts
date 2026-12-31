import { ConflictException } from '@nestjs/common';
import {
  type InventoryTransaction,
  PartsReservationStatus,
  Prisma,
  TransactionType,
} from '@prisma/client';
import type { InventoryValuationService } from '../inventory/inventory-valuation.service.js';
import type { LedgerService } from '../inventory/ledger.service.js';
import { assertReturnBinAvailable } from '../parts-requisition/parts-requisition-lifecycle.release.js';
import { recomputeRequisitionStatus } from '../parts-requisition/parts-requisition.helpers.js';
import { assertLinesNotBilled } from './workshop-billed-line.guard.js';
import {
  findImportedIssue,
  returnImportedIssue,
} from './workshop-part-issue-undo-imported.js';

const ZERO = new Prisma.Decimal(0);

type Scope = { tenantId: string; siteId: string };

/** An issue booking and how much of it is still out. Today always the full row. */
type OpenIssueRow = {
  row: InventoryTransaction;
  openQuantity: Prisma.Decimal;
};

/** Newest first. The one place that knows what is open. */
export async function loadOpenIssueRows(
  tx: Prisma.TransactionClient,
  params: Scope & { lineItemIds: string[] },
): Promise<OpenIssueRow[]> {
  const rows = await tx.inventoryTransaction.findMany({
    where: {
      tenant_id: params.tenantId,
      site_id: params.siteId,
      type: TransactionType.WORKSHOP_CONSUMPTION,
      quantity: { lt: ZERO },
      reversed_by: { none: {} },
      parts_reservation: {
        workshop_task_line_item_id: { in: params.lineItemIds },
      },
    },
    orderBy: [{ createdAt: 'desc' }, { seq: 'desc' }],
  });
  return rows.map((row) => ({ row, openQuantity: row.quantity.negated() }));
}

/**
 * Reverses each issue row where it was booked, at its own cost. When the stock has to go elsewhere, it moves on in the
 * same batch, so the old location ends unchanged.
 */
export function buildIssueReversalBookings(
  entries: {
    row: InventoryTransaction;
    quantity: Prisma.Decimal;
    targetLocationId: string;
  }[],
  lineItemIdOf: (row: InventoryTransaction) => string,
) {
  return entries.flatMap(({ row, quantity, targetLocationId }) => {
    const back = {
      itemId: row.item_id,
      costBasis: row.cost_basis,
      partsReservationId: row.parts_reservation_id,
    };
    const reversal = {
      ...back,
      locationId: row.location_id,
      quantity,
      type: TransactionType.WORKSHOP_CONSUMPTION,
      referenceId: `WO-UNDO-${lineItemIdOf(row)}-${row.id}`,
      reversalOfTransactionId: row.id,
    };
    if (row.location_id === targetLocationId) return [reversal];
    const move = { ...back, referenceId: `WO-UNDO-MOVE-${row.id}` };
    return [
      reversal,
      {
        ...move,
        locationId: row.location_id,
        quantity: quantity.negated(),
        type: TransactionType.TRANSFER_OUT,
      },
      {
        ...move,
        locationId: targetLocationId,
        quantity,
        type: TransactionType.TRANSFER_IN,
      },
    ];
  });
}

/**
 * LEDGER: open issue rows add up to the issued quantity. BEFORE_CUTOVER: imported issue without a booking.
 * MISSING: neither, so the slice cannot be returned.
 */
type IssueSource = 'LEDGER' | 'BEFORE_CUTOVER' | 'MISSING';

const ISSUED_SLICE_SELECT = {
  id: true,
  status: true,
  quantity_consumed: true,
  location_id: true,
  purchase_order_item_id: true,
  detached_at: true,
  requisition_line: { select: { requisition_id: true } },
  workshop_task_line_item: {
    select: {
      id: true,
      workshop_task_id: true,
      item_no: true,
      description: true,
      catalog_item_id: true,
      catalog_item: { select: { unit: true } },
    },
  },
} satisfies Prisma.PartsReservationSelect;

export type IssuedSlice = Prisma.PartsReservationGetPayload<{
  select: typeof ISSUED_SLICE_SELECT;
}> & { issueSource: IssueSource; openRows: OpenIssueRow[] };

/** Issued slices in any status: a partly issued slice whose rest was released is CANCELLED. */
export async function loadIssuedSlices(
  db: Prisma.TransactionClient,
  params: Scope & { where: Prisma.PartsReservationWhereInput },
): Promise<IssuedSlice[]> {
  const { tenantId, siteId, where } = params;
  const slices = await db.partsReservation.findMany({
    where: {
      AND: [where],
      tenant_id: tenantId,
      quantity_consumed: { gt: ZERO },
      workshop_task_line_item: {
        workshop_task: { workshop_order: { site_id: siteId } },
      },
    },
    select: ISSUED_SLICE_SELECT,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  if (slices.length === 0) return [];
  const rows = await loadOpenIssueRows(db, {
    tenantId,
    siteId,
    lineItemIds: [
      ...new Set(slices.map((slice) => slice.workshop_task_line_item.id)),
    ],
  });
  const issued: IssuedSlice[] = [];
  for (const slice of slices) {
    const openRows = rows.filter(
      ({ row }) => row.parts_reservation_id === slice.id,
    );
    const issueSource = await resolveIssueSource(db, params, slice, openRows);
    issued.push({ ...slice, issueSource, openRows });
  }
  return issued;
}

async function resolveIssueSource(
  db: Prisma.TransactionClient,
  { tenantId, siteId }: Scope,
  slice: Omit<IssuedSlice, 'issueSource' | 'openRows'>,
  openRows: OpenIssueRow[],
): Promise<IssueSource> {
  if (openRows.length > 0) {
    const open = openRows.reduce(
      (sum, { openQuantity }) => sum.add(openQuantity),
      ZERO,
    );
    return open.equals(slice.quantity_consumed) ? 'LEDGER' : 'MISSING';
  }
  const imported = await findImportedIssue(
    db,
    tenantId,
    siteId,
    slice.workshop_task_line_item.id,
  );
  return imported?.id === slice.id ? 'BEFORE_CUTOVER' : 'MISSING';
}

export function issuedPartNotReturnable(): ConflictException {
  return new ConflictException({
    code: 'WORKSHOP_ISSUED_PART_NOT_RETURNABLE',
    message: 'The booking of an issued part is missing. Bill the order.',
  });
}

function changedDuringReturn(): ConflictException {
  return new ConflictException('Reservation changed during return.');
}

export type IssuedReturn = {
  reservationId: string;
  quantity: Prisma.Decimal;
  locationId: string;
};

type ReturnedIssuedLine = {
  lineId: string;
  taskId: string;
  label: string;
  returned: Prisma.Decimal;
  locationIds: string[];
};

type ReturnServices = {
  ledger: LedgerService;
  valuation: Pick<InventoryValuationService, 'resolveLastEk'>;
};

type SliceReturn = { slice: IssuedSlice; locationId: string };

/**
 * Books issued parts straight back into bins, whole slices only, at the cost of the original issue. The caller holds
 * the task, line and reservation locks, has checked the order status and updates line quantity and status afterwards.
 */
export async function returnIssuedPartsToBins(
  tx: Prisma.TransactionClient,
  params: Scope & ReturnServices & { returns: IssuedReturn[] },
): Promise<ReturnedIssuedLine[]> {
  const { tenantId, siteId, returns } = params;
  if (returns.length === 0) return [];
  const entries = await loadSliceReturns(tx, params);
  await assertLinesNotBilled(tx, tenantId, [
    ...new Set(entries.map(({ slice }) => slice.workshop_task_line_item.id)),
  ]);
  for (const bin of new Set(returns.map((entry) => entry.locationId))) {
    await assertReturnBinAvailable(tx, tenantId, siteId, bin);
  }

  await returnLedgerSlices(
    tx,
    params,
    entries.filter(({ slice }) => slice.issueSource === 'LEDGER'),
  );
  await returnImportedSlices(
    tx,
    params,
    entries.filter(({ slice }) => slice.issueSource === 'BEFORE_CUTOVER'),
  );

  const requisitionIds = new Set(
    entries.flatMap(
      ({ slice }) => slice.requisition_line?.requisition_id ?? [],
    ),
  );
  for (const requisitionId of requisitionIds) {
    await recomputeRequisitionStatus(tx, tenantId, requisitionId);
  }
  return sumPerLine(entries);
}

async function loadSliceReturns(
  tx: Prisma.TransactionClient,
  { tenantId, siteId, returns }: Scope & { returns: IssuedReturn[] },
): Promise<SliceReturn[]> {
  const slices = await loadIssuedSlices(tx, {
    tenantId,
    siteId,
    where: { id: { in: returns.map((entry) => entry.reservationId) } },
  });
  const sliceById = new Map(slices.map((slice) => [slice.id, slice]));
  return returns.map(({ reservationId, quantity, locationId }) => {
    const slice = sliceById.get(reservationId);
    if (!slice?.quantity_consumed.equals(quantity)) throw changedDuringReturn();
    if (slice.issueSource === 'MISSING') throw issuedPartNotReturnable();
    return { slice, locationId };
  });
}

/** One batch: the ledger locks its valuation rows sorted, and a tote the order no longer holds nets to zero. */
async function returnLedgerSlices(
  tx: Prisma.TransactionClient,
  { tenantId, ledger }: { tenantId: string; ledger: LedgerService },
  entries: SliceReturn[],
): Promise<void> {
  if (entries.length === 0) return;
  const lineIdBySlice = new Map(
    entries.map(({ slice }) => [slice.id, slice.workshop_task_line_item.id]),
  );
  await ledger.recordTransactions(
    buildIssueReversalBookings(
      entries.flatMap(({ slice, locationId }) =>
        slice.openRows.map(({ row, openQuantity }) => ({
          row,
          quantity: openQuantity,
          targetLocationId: locationId,
        })),
      ),
      (row) => lineIdBySlice.get(row.parts_reservation_id ?? '') ?? '',
    ),
    tx,
  );
  for (const { slice } of entries) {
    await takeBackFromSlice(tx, tenantId, slice, slice.quantity_consumed);
  }
}

/** The remaining commitment stays equal, so an active slice keeps its status and is released by the caller. */
async function takeBackFromSlice(
  tx: Prisma.TransactionClient,
  tenantId: string,
  slice: IssuedSlice,
  quantity: Prisma.Decimal,
): Promise<void> {
  const consumed = slice.quantity_consumed.sub(quantity);
  const ends =
    slice.status === PartsReservationStatus.FULFILLED && consumed.isZero();
  const { count } = await tx.partsReservation.updateMany({
    where: {
      id: slice.id,
      tenant_id: tenantId,
      status: slice.status,
      quantity_consumed: slice.quantity_consumed,
    },
    data: {
      quantity_consumed: consumed,
      quantity_returned: { increment: quantity },
      ...(ends ? { status: PartsReservationStatus.CANCELLED } : {}),
      ...(ends && slice.purchase_order_item_id && !slice.detached_at
        ? { detached_at: new Date() }
        : {}),
    },
  });
  if (count !== 1) throw changedDuringReturn();
}

const compareText = (a: string, b: string): number =>
  a < b ? -1 : Number(a > b);

/** Each one is booked on its own, so the article order keeps the valuation locks sorted. */
async function returnImportedSlices(
  tx: Prisma.TransactionClient,
  { tenantId, siteId, ledger, valuation }: Scope & ReturnServices,
  entries: SliceReturn[],
): Promise<void> {
  const itemOf = ({ slice }: SliceReturn) =>
    slice.workshop_task_line_item.catalog_item_id ?? '';
  const sorted = [...entries].sort(
    (a, b) =>
      compareText(itemOf(a), itemOf(b)) || compareText(a.slice.id, b.slice.id),
  );
  for (const { slice, locationId } of sorted) {
    const returned = await returnImportedIssue(tx, {
      tenantId,
      siteId,
      lineItemId: slice.workshop_task_line_item.id,
      returnLocationId: locationId,
      ledger,
      valuation,
    });
    if (!returned?.equals(slice.quantity_consumed)) {
      throw issuedPartNotReturnable();
    }
  }
}

function sumPerLine(entries: SliceReturn[]): ReturnedIssuedLine[] {
  const lines = new Map<string, ReturnedIssuedLine>();
  for (const { slice, locationId } of entries) {
    const line = slice.workshop_task_line_item;
    const known = lines.get(line.id);
    lines.set(line.id, {
      lineId: line.id,
      taskId: line.workshop_task_id,
      label: line.description,
      returned: slice.quantity_consumed.add(known?.returned ?? ZERO),
      locationIds: [...new Set([...(known?.locationIds ?? []), locationId])],
    });
  }
  return [...lines.values()];
}
