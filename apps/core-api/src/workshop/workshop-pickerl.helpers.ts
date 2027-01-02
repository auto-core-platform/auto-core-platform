import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';

export const PICKERL_TASK_TITLE = '§57a Begutachtung';
export const PICKERL_TEMPLATE_CODE = 'PICKERL_57A_PREP';

/**
 * Matches orders that carry the §57a preparation checklist, found by the template code
 * (independent of the renamed or translated task title).
 */
export function pickerlOrderMatch(
  tenantId: string,
): Prisma.WorkshopOrderWhereInput {
  return {
    inspections: {
      some: {
        inspection_template: {
          tenant_id: tenantId,
          code: PICKERL_TEMPLATE_CODE,
        },
      },
    },
  };
}

export function assertCanCreatePickerlOrder(role: string | undefined): void {
  if (
    role !== 'OWNER' &&
    role !== 'ADMIN' &&
    role !== 'SALES' &&
    !TenantContextStorage.isGrantedByCustomRole()
  ) {
    throw new ForbiddenException(
      'Only OWNER, ADMIN, or SALES can create a §57a workshop order.',
    );
  }
}

/** The tenant's §57a checklist of the task, as the flag `has_pickerl_checklist` needs it. */
export function pickerlChecklistSelect(tenantId: string) {
  return {
    where: {
      tenant_id: tenantId,
      inspection_template: {
        tenant_id: tenantId,
        code: PICKERL_TEMPLATE_CODE,
      },
    },
    select: { id: true },
  } satisfies Prisma.WorkshopTask$inspectionsArgs;
}

/** Ids of the given §57a tasks that carry the checklist; no query when there is no §57a task. */
export async function findTaskIdsWithPickerlChecklist(
  prisma: Pick<Prisma.TransactionClient, 'workshopInspection'>,
  tenantId: string,
  tasks: Array<{ id: string; is_pickerl?: boolean }>,
): Promise<Set<string | null>> {
  const taskIds = tasks
    .filter((task) => task.is_pickerl)
    .map((task) => task.id);
  if (taskIds.length === 0) return new Set();
  const inspections = await prisma.workshopInspection.findMany({
    where: {
      ...pickerlChecklistSelect(tenantId).where,
      workshop_task_id: { in: taskIds },
    },
    select: { workshop_task_id: true },
  });
  return new Set(inspections.map((inspection) => inspection.workshop_task_id));
}

async function findPickerlTemplate(
  tx: Prisma.TransactionClient,
  tenantId: string,
) {
  const template = await tx.inspectionTemplate.findFirst({
    where: {
      tenant_id: tenantId,
      code: PICKERL_TEMPLATE_CODE,
      version: 1,
      is_active: true,
    },
    include: {
      items: {
        where: { tenant_id: tenantId, is_active: true },
        orderBy: { sort_order: 'asc' },
      },
    },
  });
  if (!template) {
    throw new NotFoundException(
      'The tenant has no active §57a preparation checklist template.',
    );
  }
  return template;
}

type PickerlTemplate = Awaited<ReturnType<typeof findPickerlTemplate>>;

async function createInspectionFromTemplate(
  tx: Prisma.TransactionClient,
  template: PickerlTemplate,
  task: { tenantId: string; orderId: string; taskId: string },
) {
  await tx.workshopInspection.create({
    data: {
      tenant_id: task.tenantId,
      workshop_order_id: task.orderId,
      workshop_task_id: task.taskId,
      inspection_template_id: template.id,
      title: template.title,
      items: {
        create: template.items.map((item) => ({
          inspection_template_item_id: item.id,
          label_snapshot: item.label,
          unit: item.unit,
        })),
      },
    },
  });
}

/** Adds the tenant's §57a checklist to an existing task. */
export async function createPickerlInspection(
  tx: Prisma.TransactionClient,
  task: { tenantId: string; orderId: string; taskId: string },
) {
  const template = await findPickerlTemplate(tx, task.tenantId);
  await createInspectionFromTemplate(tx, template, task);
}

export async function createPickerlTaskAndInspection(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  mechanicNotes?: string,
) {
  // Before the task: a tenant without template must not be left with a task.
  const template = await findPickerlTemplate(tx, tenantId);

  const task = await tx.workshopTask.create({
    data: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      title: PICKERL_TASK_TITLE,
      is_pickerl: true,
      ...(mechanicNotes ? { mechanic_notes: mechanicNotes } : {}),
    },
  });

  await createInspectionFromTemplate(tx, template, {
    tenantId,
    orderId,
    taskId: task.id,
  });

  return task;
}
