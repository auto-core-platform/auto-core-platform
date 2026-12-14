import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  isOpenPartRequestLine,
  isTaskBlockedByParts,
  listBlockingPartLineIds,
  isPartLineBlockingCompletion,
  type TaskPartsGateLineState,
} from './parts-requisition.helpers.js';

/** Completing a task is blocked by part lines that are picked but not yet issued (back-office route). */
export const WORKSHOP_TASK_PARTS_INCOMPLETE = 'WORKSHOP_TASK_PARTS_INCOMPLETE';
/** Completing a task is blocked by a free-text part request nobody fulfilled or cancelled (both routes). */
export const TASK_HAS_OPEN_PART_REQUEST = 'TASK_HAS_OPEN_PART_REQUEST';

export type BlockingPartLine = TaskPartsGateLineState & {
  id: string;
  item_no?: string | null;
  description: string;
  quantity: unknown;
};

function partLabel(part: BlockingPartLine): string {
  const name = part.item_no
    ? `${part.item_no} ${part.description}`
    : part.description;
  return `${name} ×${Number(part.quantity)}`;
}

/**
 * The 409 for a task that cannot be completed because of its parts. An open free-text request wins over the
 * generic code, because it needs a different next step (cancel it or let the parts desk fulfil it). `parts`
 * names the offending lines (`BP-1014-ZF Brake pad ×2, ...`).
 */
export function taskPartsBlockedConflict(
  lines: ReadonlyArray<BlockingPartLine>,
  blockingIds: ReadonlySet<string>,
  incompleteCode: string,
  incompleteMessage: string,
): ConflictException {
  const blocking = lines.filter(
    (line) => blockingIds.has(line.id) || isPartLineBlockingCompletion(line),
  );
  const requests = blocking.filter(isOpenPartRequestLine);
  if (requests.length > 0) {
    return new ConflictException({
      code: TASK_HAS_OPEN_PART_REQUEST,
      message: 'Task cannot be completed while a part request is open.',
      parts: requests.map(partLabel).join(', '),
    });
  }
  return new ConflictException({
    code: incompleteCode,
    message: incompleteMessage,
    parts: blocking.map(partLabel).join(', '),
  });
}

/**
 * Loads the part lines and reservations of a task and throws the 409 when something still blocks its completion.
 * One gate for the mechanic and the back-office route, so they never disagree.
 */
export async function assertTaskPartsComplete(
  tx: Prisma.TransactionClient,
  tenantId: string,
  taskId: string,
  incompleteCode: string,
  incompleteMessage: string,
): Promise<void> {
  const lines =
    (await tx.workshopTaskLineItem.findMany({
      where: { tenant_id: tenantId, workshop_task_id: taskId },
      select: {
        id: true,
        item_no: true,
        description: true,
        quantity: true,
        part_execution_status: true,
        catalog_item_id: true,
      },
    })) ?? [];
  const reservations =
    (await tx.partsReservation.findMany({
      where: {
        tenant_id: tenantId,
        workshop_task_line_item: { workshop_task_id: taskId },
      },
      select: {
        workshop_task_line_item_id: true,
        status: true,
        quantity: true,
        quantity_consumed: true,
        quantity_returned: true,
        quantity_staged: true,
      },
    })) ?? [];
  if (isTaskBlockedByParts({ lines, reservations })) {
    throw taskPartsBlockedConflict(
      lines,
      listBlockingPartLineIds(lines, reservations),
      incompleteCode,
      incompleteMessage,
    );
  }
}
