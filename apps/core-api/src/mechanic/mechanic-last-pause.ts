import { type Prisma, WorkshopTaskStatus } from '@prisma/client';
import type { MechanicLastPauseDto } from './dto/mechanic-last-pause.dto.js';

/** Fields of a labor entry that describe why and by whom work was interrupted. */
export const LAST_PAUSE_SELECT = {
  workshop_task_id: true,
  employee_id: true,
  ended_at: true,
  pause_reason: true,
  pause_note: true,
  employee: { select: { name: true } },
} satisfies Prisma.LaborEntrySelect;

type PauseEntry = Prisma.LaborEntryGetPayload<{
  select: typeof LAST_PAUSE_SELECT;
}>;

const STARTED_STATUSES: ReadonlySet<WorkshopTaskStatus> = new Set([
  WorkshopTaskStatus.IN_PROGRESS,
  WorkshopTaskStatus.PAUSED,
  WorkshopTaskStatus.WAITING_PARTS,
  WorkshopTaskStatus.WAITING_CUSTOMER,
]);

/**
 * AUT-3200: the latest interruption of one task for the assigned mechanic. `entries` are all labor entries of that
 * task; null while somebody is clocked in. The predecessor is named only when the latest entry is not the mechanic's.
 */
export function toLastPause(
  status: WorkshopTaskStatus,
  entries: readonly PauseEntry[],
  mechanicId: string,
): MechanicLastPauseDto | null {
  if (!STARTED_STATUSES.has(status)) return null;
  let latest: (PauseEntry & { ended_at: Date }) | null = null;
  for (const entry of entries) {
    const { ended_at } = entry;
    if (ended_at === null) return null;
    if (!latest || ended_at > latest.ended_at) latest = { ...entry, ended_at };
  }
  if (!latest) return null;
  const predecessorName =
    latest.employee_id === mechanicId ? null : latest.employee.name;
  // An own entry without a reason tells the mechanic nothing.
  if (!predecessorName && !latest.pause_reason) return null;
  return {
    reason: latest.pause_reason,
    note: latest.pause_note,
    pausedAt: latest.ended_at.toISOString(),
    predecessorName,
  };
}
