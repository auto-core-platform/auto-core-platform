import type { Prisma } from '@prisma/client';
import type { WorkshopKpiOpenLaborEntryDto } from './dto/workshop-kpi-reports.dto.js';

/** AUT-1970: what the KPI report needs from a still-running labor entry. */
export const openEntrySelect = {
  id: true,
  employee_id: true,
  started_at: true,
  workshop_task: {
    select: {
      title: true,
      workshop_order: { select: { id: true, order_number: true } },
    },
  },
} satisfies Prisma.LaborEntrySelect;

export type OpenLaborEntryRecord = Prisma.LaborEntryGetPayload<{
  select: typeof openEntrySelect;
}>;

function toOpenLaborEntryDto(
  entry: OpenLaborEntryRecord,
  period: string,
  mechanicName: string | null,
): WorkshopKpiOpenLaborEntryDto {
  return {
    id: entry.id,
    period,
    mechanic_id: entry.employee_id,
    mechanic_name: mechanicName,
    started_at: entry.started_at.toISOString(),
    task_title: entry.workshop_task.title,
    workshop_order_id: entry.workshop_task.workshop_order.id,
    order_number: entry.workshop_task.workshop_order.order_number,
  };
}

/** Forgotten entries started before `from` still run, so only the end of the range bounds the start. */
export function openEntriesQuery(
  tenantId: string,
  siteId: string,
  rangeEnd: Date,
) {
  return {
    where: {
      tenant_id: tenantId,
      ended_at: null,
      started_at: { lt: rangeEnd },
      workshop_task: {
        tenant_id: tenantId,
        workshop_order: { tenant_id: tenantId, site_id: siteId },
      },
    },
    orderBy: { started_at: 'asc' as const },
    select: openEntrySelect,
  };
}

interface OpenEntrySlot {
  mechanicName: string | null;
  period: string;
  accumulator: { openEntries: number };
}

/**
 * AUT-1970: an open entry counts in the period of its start, or in the first
 * period when it started before the range. `locate` returns undefined for
 * entries that belong to no report row; those are neither counted nor listed.
 */
export function collectOpenEntries(
  entries: OpenLaborEntryRecord[],
  rangeStart: Date,
  locate: (
    entry: OpenLaborEntryRecord,
    counted: Date,
  ) => OpenEntrySlot | undefined,
): WorkshopKpiOpenLaborEntryDto[] {
  const listed: WorkshopKpiOpenLaborEntryDto[] = [];
  for (const entry of entries) {
    const counted = new Date(
      Math.max(entry.started_at.getTime(), rangeStart.getTime()),
    );
    const slot = locate(entry, counted);
    if (!slot) continue;
    slot.accumulator.openEntries += 1;
    listed.push(toOpenLaborEntryDto(entry, slot.period, slot.mechanicName));
  }
  return listed;
}
