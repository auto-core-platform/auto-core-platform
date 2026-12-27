import { BadRequestException, NotFoundException } from '@nestjs/common';
import { type Prisma, WorkshopTaskStatus } from '@prisma/client';
import { assertOrderEditable } from './workshop-order.helpers.js';
import {
  createPickerlInspection,
  pickerlChecklistSelect,
} from './workshop-pickerl.helpers.js';
import { lockWorkshopRows } from './workshop-task.helpers.js';

/** AUT-3204: adds the missing checklist of an open §57a task; does nothing when it has one. */
export async function addMissingPickerlChecklist(
  tx: Prisma.TransactionClient,
  scope: {
    tenantId: string;
    siteId: string;
    orderId: string;
    taskId: string;
  },
) {
  const { tenantId, siteId, orderId, taskId } = scope;
  await lockWorkshopRows({
    tx,
    tableName: 'workshop_tasks',
    tenantId,
    siteId,
    ids: [taskId],
  });
  const task = await tx.workshopTask.findFirst({
    where: {
      id: taskId,
      tenant_id: tenantId,
      workshop_order_id: orderId,
      workshop_order: { site_id: siteId },
    },
    select: {
      status: true,
      is_pickerl: true,
      workshop_order: { select: { status: true, purpose: true } },
      inspections: pickerlChecklistSelect(tenantId),
    },
  });
  if (!task) {
    throw new NotFoundException('Workshop task not found');
  }
  if (task.inspections.length > 0) return;
  assertOrderEditable(task.workshop_order);
  if (!task.is_pickerl || task.status === WorkshopTaskStatus.DONE) {
    throw new BadRequestException(
      'Only an open §57a task can get the preparation checklist.',
    );
  }
  await createPickerlInspection(tx, { tenantId, orderId, taskId });
}
