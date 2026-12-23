import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PICKERL_TEMPLATE_CODE } from './workshop-pickerl.helpers.js';

export const WORKSHOP_INSPECTION_ITEMS_OPEN = 'WORKSHOP_INSPECTION_ITEMS_OPEN';
export const WORKSHOP_INSPECTION_DEFECT_NOTE_MISSING =
  'WORKSHOP_INSPECTION_DEFECT_NOTE_MISSING';

/**
 * AUT-3190: a §57a task is completed only when every checklist point has a verdict and every defect has a note.
 * One gate for the mechanic and the back-office routes. Tasks without the §57a checklist have no items here.
 */
export async function assertPickerlChecklistComplete(
  tx: Prisma.TransactionClient,
  tenantId: string,
  taskId: string,
): Promise<void> {
  const items = await tx.workshopInspectionItem.findMany({
    where: {
      tenant_id: tenantId,
      workshop_inspection: {
        tenant_id: tenantId,
        workshop_task_id: taskId,
        inspection_template: {
          tenant_id: tenantId,
          code: PICKERL_TEMPLATE_CODE,
        },
      },
    },
    select: { passed: true, notes: true },
  });
  const open = items.filter((item) => item.passed === null).length;
  if (open > 0) {
    throw new ConflictException({
      code: WORKSHOP_INSPECTION_ITEMS_OPEN,
      message: 'The task cannot be completed while checklist points are open.',
      open: String(open),
    });
  }
  if (items.some((item) => item.passed === false && !item.notes?.trim())) {
    throw new ConflictException({
      code: WORKSHOP_INSPECTION_DEFECT_NOTE_MISSING,
      message: 'The task cannot be completed while a defect has no note.',
    });
  }
}
