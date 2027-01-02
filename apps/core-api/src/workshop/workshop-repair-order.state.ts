import {
  RepairOrderRequirement,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
  WorkshopRepairOrderStatus,
  type Prisma,
} from '@prisma/client';
import type {
  RepairOrderDocumentDto,
  RepairOrderStateDto,
} from './dto/workshop-repair-order.dto.js';
import {
  repairOrderContentHash,
  type RepairOrderOrder,
  type RepairOrderSnapshot,
} from './workshop-repair-order.content.js';

export const REPAIR_ORDER_ROW_SELECT = {
  id: true,
  status: true,
  channel: true,
  signed_by_name: true,
  signed_at: true,
  created_at: true,
  price_mode: true,
  upper_limit_cents: true,
  terms_version: true,
  scan_storage_key: true,
  snapshot_json: true,
} satisfies Prisma.WorkshopRepairOrderSelect;

export type RepairOrderRow = Prisma.WorkshopRepairOrderGetPayload<{
  select: typeof REPAIR_ORDER_ROW_SELECT;
}>;

/** Nobody is asked any more once the work is over or the order is gone. */
const FINISHED_STATUSES: ReadonlySet<WorkshopOrderStatus> = new Set([
  WorkshopOrderStatus.COMPLETED,
  WorkshopOrderStatus.INVOICED,
  WorkshopOrderStatus.CANCELLED,
]);

function toDocument(
  row: RepairOrderRow,
  canReadCustomer: boolean,
): RepairOrderDocumentDto {
  return {
    id: row.id,
    status: row.status,
    channel: row.channel,
    signedByName: canReadCustomer ? row.signed_by_name : null,
    signedAt: row.signed_at,
    createdAt: row.created_at,
    priceMode: row.price_mode,
    upperLimitCents: row.upper_limit_cents,
    termsVersion: row.terms_version,
    hasScan: Boolean(row.scan_storage_key),
  };
}

/** Tasks added after every signature; none while nothing is signed. */
export function unsignedTaskIds(
  tasks: { id: string }[],
  signedSnapshots: unknown[],
): string[] {
  if (signedSnapshots.length === 0) return [];
  const signed = new Set(
    signedSnapshots.flatMap((snapshot) =>
      (snapshot as RepairOrderSnapshot).tasks.map((task) => task.id),
    ),
  );
  return tasks.filter((task) => !signed.has(task.id)).map((task) => task.id);
}

export function buildRepairOrderState(input: {
  order: RepairOrderOrder;
  requirement: RepairOrderRequirement;
  rows: RepairOrderRow[];
  approvedEstimate: boolean;
  workStarted: boolean;
  waiver: RepairOrderStateDto['waiver'];
  canReadCustomer: boolean;
}): RepairOrderStateDto {
  const { order, requirement, rows, approvedEstimate, waiver } = input;
  const { content } = order;
  const isInternal = order.purpose === WorkshopOrderPurpose.STOCK_PREP;
  const signedRows = rows.filter(
    (row) => row.status === WorkshopRepairOrderStatus.SIGNED,
  );
  const signed = signedRows.length > 0;
  const needed =
    requirement !== RepairOrderRequirement.OFF &&
    !isInternal &&
    !FINISHED_STATUSES.has(order.status) &&
    !signed &&
    !approvedEstimate &&
    !waiver;
  return {
    requirement,
    isInternal,
    needed,
    blocksWorkStart:
      needed &&
      requirement === RepairOrderRequirement.REQUIRED &&
      !input.workStarted,
    signed,
    approvedEstimate,
    waiver,
    documents: rows.map((row) => toDocument(row, input.canReadCustomer)),
    unsignedTaskIds: isInternal
      ? []
      : unsignedTaskIds(
          content.tasks,
          signedRows.map((row) => row.snapshot_json),
        ),
    draft: input.canReadCustomer
      ? {
          contentSha256: repairOrderContentHash(content),
          customer: content.customer,
          payer: content.payer,
          vehicle: content.vehicle,
          reportedIssue: content.reportedIssue,
          tasks: content.tasks,
          linesTotalGrossCents: content.linesTotalGrossCents,
          approvalLimitCents: order.approvalLimitCents,
          wishedDateDefault: order.wishedDateDefault,
          terms: content.terms,
        }
      : null,
  };
}
