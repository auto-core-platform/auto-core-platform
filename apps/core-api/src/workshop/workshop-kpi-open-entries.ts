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

export function toOpenLaborEntryDto(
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
