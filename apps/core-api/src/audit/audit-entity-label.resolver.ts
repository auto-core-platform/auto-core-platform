import type { PrismaService } from '../prisma/prisma.service.js';
import { AuditQueryBuilder } from './audit-query.builder.js';

type LabelClient = Pick<
  PrismaService,
  'workshopTask' | 'workshopTaskLineItem' | 'laborEntry' | 'creditNote'
>;

type EntityRef = {
  entity_type: string;
  entity_id: string;
  entity_label: string | null;
};

const MAX_LABEL_LENGTH = 200;

const clip = (value: string): string => value.slice(0, MAX_LABEL_LENGTH);

const taskLabel = (task: {
  title: string;
  workshop_order: { order_number: string | null };
}): string =>
  clip(
    [task.title.trim(), task.workshop_order.order_number]
      .filter(Boolean)
      .join(' · '),
  );

const idsOf = (refs: readonly EntityRef[], entityType: string): string[] => [
  ...new Set(
    refs
      .filter((ref) => ref.entity_type === entityType)
      .map((ref) => ref.entity_id),
  ),
];

const taskSelect = {
  id: true,
  title: true,
  workshop_order: { select: { order_number: true } },
} as const;

/**
 * Read-time labels of audited records that the log stores only as IDs (AUT-2656): the task title with its order
 * number, a task line's description, the task of a labor entry, the number of a credit note. One batched query per type, tenant-scoped, and only
 * for rows without a stored label. Records in sites the reader is not authorized for, and deleted records, resolve to
 * nothing. Nothing is written back: the log is append-only.
 */
export async function resolveAuditEntityLabels(
  prisma: LabelClient,
  tenantId: string,
  siteIds: readonly string[],
  records: readonly EntityRef[],
): Promise<Map<string, string>> {
  const open = records.filter((record) => !record.entity_label);
  const labels = new Map<string, string>();
  if (open.length === 0) return labels;
  const inSites = { workshop_order: { site_id: { in: [...siteIds] } } };
  const taskIds = idsOf(open, 'WorkshopTask');
  const lineIds = idsOf(open, 'WorkshopTaskLineItem');
  // AUT-3001: a logged correction of clocked time points at the same labor entry
  const entryIds = [
    ...new Set([
      ...idsOf(open, 'LaborEntry'),
      ...idsOf(open, 'LaborEntryCorrection'),
    ]),
  ];
  // Draft entries were written before the number existed.
  const creditNoteIds = idsOf(open, 'CreditNote');
  const [tasks, lines, entries, creditNotes] = await Promise.all([
    taskIds.length
      ? prisma.workshopTask.findMany({
          where: { tenant_id: tenantId, id: { in: taskIds }, ...inSites },
          select: taskSelect,
        })
      : [],
    lineIds.length
      ? prisma.workshopTaskLineItem.findMany({
          where: {
            tenant_id: tenantId,
            id: { in: lineIds },
            workshop_task: inSites,
          },
          select: { id: true, description: true },
        })
      : [],
    entryIds.length
      ? prisma.laborEntry.findMany({
          where: {
            tenant_id: tenantId,
            id: { in: entryIds },
            workshop_task: inSites,
          },
          select: { id: true, workshop_task: { select: taskSelect } },
        })
      : [],
    creditNoteIds.length
      ? prisma.creditNote.findMany({
          where: {
            tenant_id: tenantId,
            id: { in: creditNoteIds },
            site_id: { in: [...siteIds] },
          },
          select: { id: true, credit_number: true },
        })
      : [],
  ]);
  const put = (type: string, id: string, label: string) => {
    if (label) labels.set(AuditQueryBuilder.entityKey(type, id), label);
  };
  for (const note of creditNotes) {
    put('CreditNote', note.id, note.credit_number ?? '');
  }
  for (const task of tasks) put('WorkshopTask', task.id, taskLabel(task));
  for (const line of lines) {
    put('WorkshopTaskLineItem', line.id, clip(line.description.trim()));
  }
  for (const entry of entries) {
    const label = taskLabel(entry.workshop_task);
    put('LaborEntry', entry.id, label);
    put('LaborEntryCorrection', entry.id, label);
  }
  return labels;
}
