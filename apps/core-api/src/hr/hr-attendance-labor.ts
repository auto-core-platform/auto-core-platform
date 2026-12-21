import { LaborPauseReason, Prisma, WorkshopTaskStatus } from '@prisma/client';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { PausedTaskDto } from './dto/hr-clock.dto.js';

export type PausedTaskWithSite = PausedTaskDto & { siteId: string | null };

export function toPausedTaskDtos(
  tasks: readonly PausedTaskWithSite[],
): PausedTaskDto[] {
  return tasks.map(({ id, title }) => ({ id, title }));
}

/** Each paused task goes to the site room of its order (AUT-2705, ADR-0022), not to the whole tenant. */
export function emitPausedTasks(
  realtime: DashboardRealtimeService,
  tenantId: string,
  pausedTasks: readonly PausedTaskWithSite[],
): void {
  for (const { id, siteId } of pausedTasks) {
    // An order without a site has no room to go to; never fall back to the tenant room.
    if (!siteId) continue;
    realtime.emitEntityUpdated(tenantId, {
      type: 'WORKSHOP_TASK',
      action: 'UPDATED',
      entityId: id,
      siteId,
    });
  }
}

/**
 * AUT-1478: attendance and order time must not diverge. Leaving, pausing or going to the doctor closes the
 * employee's open labor entries at the punch time; the task becomes PAUSED and stays resumable. AUT-2319: the
 * entry gets the dedicated `ATTENDANCE_PUNCH` reason, distinguishable from a manual `OTHER` pause and from the
 * nightly `AUTO_SHIFT_CLOSE`.
 *
 * `clampToStart` (AUT-3000, correction/cancel in the office): entries that started after `endedAt` are closed
 * too, at their own start, so the end never lies before the start. A punch keeps them running instead (a backdated
 * punch must not stop entries that started after it).
 */
export async function closeOpenLaborEntries(
  tx: Prisma.TransactionClient,
  tenantId: string,
  employeeId: string,
  endedAt: Date,
  clampToStart = false,
): Promise<PausedTaskWithSite[]> {
  const openEntries = await tx.laborEntry.findMany({
    where: {
      tenant_id: tenantId,
      employee_id: employeeId,
      ended_at: null,
      ...(clampToStart ? {} : { started_at: { lte: endedAt } }),
    },
    select: {
      id: true,
      started_at: true,
      workshop_task_id: true,
      workshop_task: {
        select: {
          title: true,
          workshop_order: { select: { site_id: true } },
        },
      },
    },
  });
  for (const entry of openEntries) {
    await tx.laborEntry.updateMany({
      where: { id: entry.id, tenant_id: tenantId, ended_at: null },
      data: {
        ended_at: entry.started_at > endedAt ? entry.started_at : endedAt,
        pause_reason: LaborPauseReason.ATTENDANCE_PUNCH,
      },
    });
    await tx.workshopTask.updateMany({
      where: {
        id: entry.workshop_task_id,
        tenant_id: tenantId,
        status: WorkshopTaskStatus.IN_PROGRESS,
      },
      data: { status: WorkshopTaskStatus.PAUSED },
    });
  }
  return openEntries.map((entry) => ({
    id: entry.workshop_task_id,
    title: entry.workshop_task.title,
    siteId: entry.workshop_task.workshop_order.site_id,
  }));
}
