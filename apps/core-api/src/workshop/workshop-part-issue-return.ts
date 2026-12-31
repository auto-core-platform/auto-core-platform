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
import { changedDuringReturn } from './workshop-part-issue-errors.js';
import {
  findImportedIssue,
  returnImportedIssue,
} from './workshop-part-issue-undo-imported.js';

const ZERO = new Prisma.Decimal(0);

type Scope = { tenantId: string; siteId: string };

/**
 * Reference of a return that leaves a rest of the issue row out (AUT-4827). Such a booking is not linked to the row:
 * the link means that the row is closed.
 */
const PARTIAL_RETURN_PREFIX = 'WO-RETURN-';
const partialReturnReference = (rowId: string) =>
  `${PARTIAL_RETURN_PREFIX}${rowId}`;

/** An issue booking and how much of it is still out: its quantity without the partial returns. */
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
      parts_reservation: {
        workshop_task_line_item_id: { in: params.lineItemIds },
      },
      OR: [
        { quantity: { lt: ZERO }, reversed_by: { none: {} } },
        {
          quantity: { gt: ZERO },
          reversal_of_transaction_id: null,
          reference_id: { startsWith: PARTIAL_RETURN_PREFIX },
        },
      ],
    },
    orderBy: [{ createdAt: 'desc' }, { seq: 'desc' }],
  });
  const returned = new Map<string, Prisma.Decimal>();
  for (const { quantity, reference_id: reference } of rows) {
    if (quantity.gt(ZERO) && reference) {
      returned.set(reference, quantity.add(returned.get(reference) ?? ZERO));
    }
  }
  return rows
    .filter((row) => row.quantity.lt(ZERO))
    .map((row) => ({
      row,
      openQuantity: row.quantity
        .negated()
        .sub(returned.get(partialReturnReference(row.id)) ?? ZERO),
    }))
    .filter(({ openQuantity }) => openQuantity.gt(ZERO));
}

/**
 * Reverses each issue row where it was booked, at its own cost. When the stock has to go elsewhere, it moves on in the
 * same batch, so the old location ends unchanged. Only a return of the whole open quantity closes the row (link).
 */
export function buildIssueReversalBookings(
  entries: {
    row: InventoryTransaction;
    quantity: Prisma.Decimal;
    openQuantity: Prisma.Decimal;
    targetLocationId: string;
  }[],
  lineItemIdOf: (row: InventoryTransaction) => string,
) {
  return entries.flatMap(
    ({ row, quantity, openQuantity, targetLocationId }) => {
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
        ...(quantity.equals(openQuantity)
          ? {
              referenceId: `WO-UNDO-${lineItemIdOf(row)}-${row.id}`,
              reversalOfTransactionId: row.id,
            }
          : { referenceId: partialReturnReference(row.id) }),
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
    },
  );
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

export type IssuedReturn = {
  reservationId: string;
  quantity: Prisma.Decimal;
  /** The issued quantity of the slice the caller saw. Left out, the whole slice has to go back. */
  issuedQuantity?: Prisma.Decimal;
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

type SliceReturn = {
  slice: IssuedSlice;
  quantity: Prisma.Decimal;
  locationId: string;
};

/** Spreads a return over the issued slices of one line: newest issue first, then parts issued before the cutover. */
export function allocateIssuedReturn(
  slices: IssuedSlice[],
  quantity: Prisma.Decimal,
  locationId: string,
): IssuedReturn[] {
  const issues = slices
    .filter((slice) => slice.issueSource === 'LEDGER')
    .flatMap((slice) =>
      slice.openRows.map(({ row, openQuantity }) => ({
        slice,
        row,
        openQuantity,
      })),
    )
    .sort(
      (a, b) =>
        b.row.createdAt.getTime() - a.row.createdAt.getTime() ||
        Number(b.row.seq - a.row.seq),
    );
  const imported = slices
    .filter((slice) => slice.issueSource === 'BEFORE_CUTOVER')
    .map((slice) => ({ slice, openQuantity: slice.quantity_consumed }));
  const bySlice = new Map<string, IssuedReturn>();
  let rest = quantity;
  for (const { slice, openQuantity } of [...issues, ...imported]) {
    if (rest.lte(ZERO)) break;
    const take = Prisma.Decimal.min(rest, openQuantity);
    bySlice.set(slice.id, {
      reservationId: slice.id,
      quantity: take.add(bySlice.get(slice.id)?.quantity ?? ZERO),
      issuedQuantity: slice.quantity_consumed,
      locationId,
    });
    rest = rest.sub(take);
  }
  if (rest.gt(ZERO)) throw issuedPartNotReturnable();
  return [...bySlice.values()];
}

/**
 * Books issued parts straight back into bins, at the cost of the original issue. The caller holds the task, line and
 * reservation locks, has checked the order status and updates line quantity and status afterwards.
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
  return returns.map((entry) => {
    const { reservationId, quantity, locationId } = entry;
    const slice = sliceById.get(reservationId);
    if (
      !slice?.quantity_consumed.equals(entry.issuedQuantity ?? quantity) ||
      quantity.lte(ZERO) ||
      quantity.gt(slice.quantity_consumed)
    ) {
      throw changedDuringReturn();
    }
    if (slice.issueSource === 'MISSING') throw issuedPartNotReturnable();
    return { slice, quantity, locationId };
  });
}

/** The open rows of a slice, newest first, until the returned quantity is reached. */
function takeOpenRows({ slice, quantity, locationId }: SliceReturn) {
  let rest = quantity;
  return slice.openRows.flatMap(({ row, openQuantity }) => {
    const take = Prisma.Decimal.min(rest, openQuantity);
    if (take.lte(ZERO)) return [];
    rest = rest.sub(take);
    return [
      { row, quantity: take, openQuantity, targetLocationId: locationId },
    ];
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
      entries.flatMap(takeOpenRows),
      (row) => lineIdBySlice.get(row.parts_reservation_id ?? '') ?? '',
    ),
    tx,
  );
  for (const { slice, quantity } of entries) {
    await takeBackFromSlice(tx, tenantId, slice, quantity);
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
  for (const { slice, quantity, locationId } of sorted) {
    const returned = await returnImportedIssue(tx, {
      tenantId,
      siteId,
      lineItemId: slice.workshop_task_line_item.id,
      returnLocationId: locationId,
      quantity,
      ledger,
      valuation,
    });
    if (!returned?.equals(quantity)) {
      throw issuedPartNotReturnable();
    }
  }
}

function sumPerLine(entries: SliceReturn[]): ReturnedIssuedLine[] {
  const lines = new Map<string, ReturnedIssuedLine>();
  for (const { slice, quantity, locationId } of entries) {
    const line = slice.workshop_task_line_item;
    const known = lines.get(line.id);
    lines.set(line.id, {
      lineId: line.id,
      taskId: line.workshop_task_id,
      label: line.description,
      returned: quantity.add(known?.returned ?? ZERO),
      locationIds: [...new Set([...(known?.locationIds ?? []), locationId])],
    });
  }
  return [...lines.values()];
}
