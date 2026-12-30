import {
  ConflictException,
  NotFoundException,
  type HttpException,
} from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  DiscountType,
  Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { linePriceFields } from '../parts-pricing/parts-pricing.load.js';
import { syncStandardFees } from '../standard-fee/standard-fee.sync.js';
import { lockTasksForStandardFees } from './workshop-order-tasks-lock.js';
import { guardBilledLines } from './workshop-billed-lines.js';
import { findTaskAndAssertEditable } from './workshop-task.helpers.js';
import { partFitmentNote } from './workshop-line-mark-fields.js';

type LineScope = {
  tenantId: string;
  siteId: string;
  orderId: string;
  taskId: string;
  lineId: string;
};

export const WORKSHOP_LINE_FREE_UNSUPPORTED_CODE =
  'WORKSHOP_LINE_FREE_UNSUPPORTED';
export const WORKSHOP_LINE_PART_CHANGED_CODE = 'WORKSHOP_LINE_PART_CHANGED';

async function findEditableLine(
  tx: Prisma.TransactionClient,
  { lineId, ...scope }: LineScope,
) {
  await findTaskAndAssertEditable({ prisma: tx, ...scope });
  const line = await tx.workshopTaskLineItem.findFirst({
    where: {
      id: lineId,
      tenant_id: scope.tenantId,
      workshop_task_id: scope.taskId,
    },
  });
  if (!line) {
    throw new NotFoundException(`Line ${lineId} not found for this task`);
  }
  return line;
}

type EditableLine = Awaited<ReturnType<typeof findEditableLine>>;

function assertCanBeFree(line: EditableLine): void {
  const priced =
    line.type === WorkshopLineItemType.LABOR ||
    line.type === WorkshopLineItemType.PART;
  if (
    !priced ||
    line.linked_line_id ||
    line.part_execution_status === WorkshopPartLineExecutionStatus.CANCELLED
  ) {
    throw lineRefused(
      WORKSHOP_LINE_FREE_UNSUPPORTED_CODE,
      'Only labor and part lines can be marked as free of charge.',
    );
  }
}

const lineRefused = (code: string, message: string): HttpException =>
  new ConflictException({ code, message });

/** Free is a price of 0 without a discount, typed by hand, so no later repricing replaces it. */
function freeColumns(line: EditableLine) {
  return {
    free_of_charge: true,
    unit_price: new Prisma.Decimal(0),
    gross_unit_price: null,
    ...(line.line_discount_type
      ? {
          // Kept as 0 %, so a draft invoice sees the removal.
          line_discount_type: DiscountType.PERCENTAGE,
          line_discount_value: new Prisma.Decimal(0),
        }
      : {}),
    ...linePriceFields(),
  };
}

/**
 * Row of the order's change history, which lists only rows of the order (AUT-4402). Ids and flags only: line texts
 * stay out of the log.
 */
async function writeOrderAudit(
  tx: Prisma.TransactionClient,
  scope: LineScope,
  field: 'line_free_of_charge' | 'line_fitment_confirmed',
  values: { before: boolean; after: boolean },
): Promise<void> {
  const user = TenantContextStorage.getUser();
  const meta = TenantContextStorage.getRequestMeta();
  await tx.auditLog.create({
    data: {
      tenant_id: scope.tenantId,
      entity_type: 'WorkshopOrder',
      entity_id: scope.orderId,
      action: AuditLogAction.UPDATE,
      actor_user_id: user?.userId ?? null,
      actor_role: user?.role ?? null,
      actor_type: user ? AuditActorType.USER : AuditActorType.SYSTEM,
      request_id: meta?.auditCorrelationId ?? meta?.requestId ?? null,
      source: 'workshop-line-mark',
      before: { [field]: values.before },
      after: { [field]: values.after, line_item_id: scope.lineId },
      changed_fields: [field],
    },
  });
}

async function bumpLineVersion(
  tx: Prisma.TransactionClient,
  { tenantId, taskId }: LineScope,
): Promise<void> {
  await tx.workshopTask.updateMany({
    where: { id: taskId, tenant_id: tenantId },
    data: { line_items_version: { increment: 1 } },
  });
}

/** AUT-4775: marks a labor or part line as free, or takes the mark off (the price then counts as missing). */
export async function setWorkshopLineFreeOfCharge(
  tx: Prisma.TransactionClient,
  scope: LineScope,
  free: boolean,
): Promise<void> {
  await lockTasksForStandardFees(tx, scope);
  const line = await findEditableLine(tx, scope);
  if (free === (line.free_of_charge === true)) return;
  if (free) assertCanBeFree(line);
  const { tenantId, siteId, orderId, taskId, lineId } = scope;
  await guardBilledLines(tx, tenantId, taskId, async () => {
    await tx.workshopTaskLineItem.updateMany({
      where: { id: lineId, tenant_id: tenantId },
      data: free ? freeColumns(line) : { free_of_charge: false },
    });
  });
  await bumpLineVersion(tx, scope);
  await writeOrderAudit(tx, scope, 'line_free_of_charge', {
    before: !free,
    after: free,
  });
  await syncStandardFees(tx, { tenantId, siteId, orderId });
}

/**
 * AUT-4775: stores who checked that the part fits, and when. `itemNo` is the part the user saw, so a part
 * replaced in the meantime is not confirmed unseen.
 */
export async function confirmWorkshopLineFitment(
  tx: Prisma.TransactionClient,
  scope: LineScope,
  itemNo: string,
): Promise<void> {
  const line = await findEditableLine(tx, scope);
  if (line.item_no !== itemNo) {
    throw lineRefused(
      WORKSHOP_LINE_PART_CHANGED_CODE,
      'The part of this line changed. Check the fitment again.',
    );
  }
  if (line.fitment_confirmed_at || !partFitmentNote(line)) return;
  await tx.workshopTaskLineItem.updateMany({
    where: { id: scope.lineId, tenant_id: scope.tenantId },
    data: {
      fitment_confirmed_at: new Date(),
      fitment_confirmed_by_user_id:
        TenantContextStorage.getUser()?.userId ?? null,
    },
  });
  await bumpLineVersion(tx, scope);
  await writeOrderAudit(tx, scope, 'line_fitment_confirmed', {
    before: false,
    after: true,
  });
}
