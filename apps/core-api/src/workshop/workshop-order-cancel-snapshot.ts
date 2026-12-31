import {
  PartsReservationStatus,
  Prisma,
  WorkshopEstimateStatus,
  type WorkshopOrderStatus,
  type WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { plannedNoticeIds } from '../vehicle/vehicle-notice-order-completion.js';
import type { CancelWorkshopOrderPreviewResponseDto } from './dto/cancel-workshop-order.dto.js';

export type CancelSnapshotLine = {
  id: string;
  workshopTaskId: string;
  catalogItemId: string | null;
  description: string;
  quantity: string;
  partExecutionStatus: WorkshopPartLineExecutionStatus | null;
  lineDiscountValue: string | null;
  /** Quantity the order held from stock or from a purchase order. */
  reserved: string;
};

/** AUT-4028: what a cancellation releases, stored on the order so that it can be taken back. */
export type CancelSnapshot = {
  status: WorkshopOrderStatus;
  rescheduleNoticeFrom: string | null;
  withdrawnEstimates: boolean;
  customerNotified: boolean;
  noticeIds: string[];
  lines: CancelSnapshotLine[];
};

type Db = Pick<
  Prisma.TransactionClient,
  'partsReservation' | 'workshopEstimateVersion'
>;

const ACTIVE_STATUSES: PartsReservationStatus[] = [
  PartsReservationStatus.OPEN,
  PartsReservationStatus.ORDERED,
  PartsReservationStatus.STAGED,
];

const ZERO = new Prisma.Decimal(0);

/** One entry per part line with an active reservation or with an issued part that goes back to a bin. */
async function findReservedLines(
  db: Db,
  tenantId: string,
  orderId: string,
  returnedReservationIds: string[] = [],
): Promise<{
  lines: CancelSnapshotLine[];
  unitByLineId: Map<string, string | null>;
}> {
  const reservations = await db.partsReservation.findMany({
    where: {
      tenant_id: tenantId,
      OR: [
        { status: { in: ACTIVE_STATUSES } },
        { id: { in: returnedReservationIds } },
      ],
      workshop_task_line_item: {
        workshop_task: { workshop_order_id: orderId },
      },
    },
    select: {
      id: true,
      status: true,
      quantity: true,
      quantity_consumed: true,
      quantity_returned: true,
      workshop_task_line_item: {
        select: {
          id: true,
          workshop_task_id: true,
          catalog_item_id: true,
          description: true,
          quantity: true,
          part_execution_status: true,
          line_discount_value: true,
          catalog_item: { select: { unit: true } },
        },
      },
    },
  });
  const lines = new Map<string, CancelSnapshotLine>();
  const unitByLineId = new Map<string, string | null>();
  for (const reservation of reservations) {
    const line = reservation.workshop_task_line_item;
    const consumed = new Prisma.Decimal(reservation.quantity_consumed ?? ZERO);
    // A released slice already gave its rest back; only its issued quantity can count.
    const open = ACTIVE_STATUSES.includes(reservation.status)
      ? new Prisma.Decimal(reservation.quantity)
          .sub(consumed)
          .sub(reservation.quantity_returned ?? ZERO)
      : ZERO;
    const returned = returnedReservationIds.includes(reservation.id)
      ? consumed
      : ZERO;
    const known = lines.get(line.id);
    lines.set(line.id, {
      id: line.id,
      workshopTaskId: line.workshop_task_id,
      catalogItemId: line.catalog_item_id,
      description: line.description,
      quantity: String(line.quantity),
      partExecutionStatus: line.part_execution_status,
      lineDiscountValue:
        line.line_discount_value == null
          ? null
          : String(line.line_discount_value),
      reserved: open
        .add(returned)
        .add(known?.reserved ?? ZERO)
        .toString(),
    });
    unitByLineId.set(line.id, line.catalog_item?.unit ?? null);
  }
  return { lines: [...lines.values()], unitByLineId };
}

export async function captureCancelSnapshot(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    orderId: string;
    status: WorkshopOrderStatus;
    rescheduleNoticeFrom: Date | null | undefined;
    withdrawnEstimates: boolean;
    customerNotified: boolean;
    /** Slices whose issued quantity goes back to a bin with this cancellation. */
    returnedReservationIds?: string[];
  },
): Promise<CancelSnapshot> {
  const { tenantId, orderId } = input;
  const { lines } = await findReservedLines(
    tx,
    tenantId,
    orderId,
    input.returnedReservationIds,
  );
  return {
    status: input.status,
    rescheduleNoticeFrom: input.rescheduleNoticeFrom?.toISOString() ?? null,
    withdrawnEstimates: input.withdrawnEstimates,
    customerNotified: input.customerNotified,
    noticeIds: await plannedNoticeIds(tx, tenantId, orderId),
    lines,
  };
}

/** What the cancel dialog names: the appointment, open or approved estimates and reserved parts. */
export async function loadCancelLosses(
  db: Db,
  tenantId: string,
  orderId: string,
  order: {
    scheduled_start_at?: Date | null;
    bay?: { name: string } | null;
  },
): Promise<
  Pick<
    CancelWorkshopOrderPreviewResponseDto,
    'appointment' | 'estimates' | 'reservedParts'
  >
> {
  const versions = await db.workshopEstimateVersion.findMany({
    where: {
      tenant_id: tenantId,
      status: {
        in: [WorkshopEstimateStatus.SENT, WorkshopEstimateStatus.APPROVED],
      },
      estimate: { workshop_order_id: orderId },
      is_latest: true,
    },
    select: { version: true, status: true },
    orderBy: { createdAt: 'asc' },
  });
  const { lines, unitByLineId } = await findReservedLines(
    db,
    tenantId,
    orderId,
  );
  return {
    appointment: order.scheduled_start_at
      ? {
          startAt: order.scheduled_start_at.toISOString(),
          bayName: order.bay?.name ?? null,
        }
      : null,
    estimates: versions.map((version) => ({
      versionNumber: version.version,
      status: version.status as 'SENT' | 'APPROVED',
    })),
    reservedParts: lines.map((line) => ({
      lineItemId: line.id,
      description: line.description,
      quantity: Number(line.reserved),
      unit: unitByLineId.get(line.id) ?? null,
    })),
  };
}
