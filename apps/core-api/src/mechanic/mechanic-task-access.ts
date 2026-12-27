import {
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { WorkshopOrderStatus, WorkshopTaskStatus } from '@prisma/client';
import { TASK_ALREADY_COMPLETED } from './mechanic-error-codes.js';
import { DashboardRealtimeSiteStorage } from '../dashboard-realtime/dashboard-realtime-site.storage.js';

export type MechanicAssignedTask = {
  id: string;
  mechanic_id: string | null;
  bay_id: string | null;
  workshop_order: {
    mechanic_id: string | null;
    bay_id: string | null;
    site_id: string | null;
  };
};

/** Prisma filter for the central site boundary: orders at a site where the mechanic holds an active membership. */
export function mechanicSiteWhere(memberSiteIds: readonly string[]): {
  site_id: { in: string[] };
} {
  return { site_id: { in: [...memberSiteIds] } };
}

/**
 * The one guard of the mechanic endpoints (AUT-2705). A task is reachable only when its order's site is one of the
 * mechanic's member sites (ADR-0022) AND it is assigned to the mechanic per ADR-0014 §2.2. Everything else is a 404,
 * the same as an unknown id, so the answer is no existence oracle.
 */
export function assertTaskAccessible<T extends MechanicAssignedTask>(
  task: T | null,
  taskId: string,
  mechanicId: string,
  memberSiteIds: readonly string[],
): asserts task is T & { workshop_order: { site_id: string } } {
  assertTaskAtMemberSite(task, taskId, memberSiteIds);
  const assigned =
    task.mechanic_id === mechanicId ||
    (task.mechanic_id === null &&
      task.workshop_order.mechanic_id === mechanicId);
  if (!assigned) {
    throw new NotFoundException(`Task ${taskId} not found.`);
  }
}

/**
 * The site half of the guard, for callers that are not assigned mechanics (back-office use of a mechanic-facing tool):
 * the order's site must be a member site, otherwise 404.
 */
export function assertTaskAtMemberSite<
  T extends { workshop_order: { site_id: string | null } },
>(
  task: T | null,
  taskId: string,
  memberSiteIds: readonly string[],
): asserts task is T & { workshop_order: { site_id: string } } {
  const siteId = task?.workshop_order.site_id;
  if (!task || !siteId || !memberSiteIds.includes(siteId)) {
    throw new NotFoundException(`Task ${taskId} not found.`);
  }
  // Realtime events of the writes that follow go to this site's room only (AUT-2705).
  DashboardRealtimeSiteStorage.enter(siteId);
}

/** A cancelled or stopped order's work is gone for the mechanic: an open task page must not keep offering "Start" (AUT-3186, AUT-3202). */
export function assertOrderNotCancelled(
  order: { status: WorkshopOrderStatus; aborted_at?: Date | null },
  taskId: string,
): void {
  const stopped =
    order.status === WorkshopOrderStatus.COMPLETED && Boolean(order.aborted_at);
  if (order.status === WorkshopOrderStatus.CANCELLED || stopped) {
    throw new NotFoundException(`Task ${taskId} not found.`);
  }
}

/**
 * Asserts that a task is not in DONE status. Throws UnprocessableEntityException
 * when already completed.
 */
export function assertTaskNotDone(status: WorkshopTaskStatus): void {
  if (status === WorkshopTaskStatus.DONE) {
    throw new UnprocessableEntityException({
      code: TASK_ALREADY_COMPLETED,
      message: 'The task is already completed.',
    });
  }
}

/**
 * Validates task existence, assignment to mechanic, and active (non-DONE) state.
 */
export function assertTaskAccessibleAndNotDone<
  T extends MechanicAssignedTask & { status: WorkshopTaskStatus },
>(
  task: T | null,
  taskId: string,
  mechanicId: string,
  memberSiteIds: readonly string[],
): asserts task is T & { workshop_order: { site_id: string } } {
  assertTaskAccessible(task, taskId, mechanicId, memberSiteIds);
  assertTaskNotDone(task.status);
}
