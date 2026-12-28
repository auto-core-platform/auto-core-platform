import { ConflictException, Inject, Injectable } from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  Prisma,
  WorkshopTaskStatus,
} from '@prisma/client';
import { AtpService } from '../inventory/atp.service.js';
import { LedgerService } from '../inventory/ledger.service.js';
import { executeReleaseReservation } from '../parts-requisition/parts-requisition-lifecycle.release.js';
import {
  resolveDeclinedTaskIds,
  selectEstimate,
} from './workshop-estimate-selection.js';
import type { WorkshopEstimateSnapshot } from './workshop-estimate-snapshot.js';
import { limitOrderToApproved } from './workshop-extra-work-limit.js';
import { ORDER_LINES_SELECT } from './workshop-estimate-overrun-sync.js';
import { lockWorkshopRows } from './workshop-task.helpers.js';

export const PARTIAL_APPROVAL_AUDIT_SOURCE =
  'workshop-estimate-partial-approval';

export type PartialApproval = {
  declinedTaskIds: string[];
  /** Gross of the approved part; the sent gross when nothing was declined. */
  approvedGross: string;
};

export type ApplyPartialApprovalInput = {
  tenantId: string;
  siteId: string;
  orderId: string;
  versionId: string;
  decidedAt: Date;
  selection: PartialApproval;
  /** The advisor who recorded it; null for the customer's own link. */
  actorUserId: string | null;
};

/** What the customer approves, checked against the sent estimate; a decline of the whole version selects nothing. */
export function partialApprovalOf(
  snapshot: WorkshopEstimateSnapshot | null,
  declinedKeys: readonly string[] | undefined,
): PartialApproval {
  if (!snapshot || !declinedKeys?.length) {
    return {
      declinedTaskIds: [],
      approvedGross: snapshot?.totals.total_gross ?? '0.00',
    };
  }
  const declinedTaskIds = resolveDeclinedTaskIds(snapshot, declinedKeys);
  return {
    declinedTaskIds,
    approvedGross: selectEstimate(snapshot, declinedTaskIds).totals.total_gross,
  };
}

function alreadyStarted(): ConflictException {
  return new ConflictException({
    code: 'ESTIMATE_TASK_ALREADY_STARTED',
    message:
      'Work on a declined task has already started. Please call the workshop.',
  });
}

/**
 * AUT-3886: takes the declined tasks out of the order in the decision's transaction. Their lines are removed the way
 * an edit removes them (reservations released), so the order, the pick list and the invoice hold approved work only.
 * The version keeps the choice, and the vehicle shows the declined work from it.
 */
@Injectable()
export class WorkshopEstimatePartialApprovalService {
  constructor(
    @Inject(AtpService) private readonly atp: AtpService,
    @Inject(LedgerService) private readonly ledger: LedgerService,
  ) {}

  async applyInTx(
    tx: Prisma.TransactionClient,
    input: ApplyPartialApprovalInput,
  ): Promise<void> {
    const { declinedTaskIds, approvedGross } = input.selection;
    if (declinedTaskIds.length === 0) return;
    const tasks = await this.loadTasks(tx, input, declinedTaskIds);
    await this.removeLines(tx, input, tasks);
    await this.closeTasks(tx, input, declinedTaskIds);
    await tx.workshopEstimateVersion.updateMany({
      where: { id: input.versionId, tenant_id: input.tenantId },
      data: {
        declined_task_ids: declinedTaskIds,
        approved_total_gross: new Prisma.Decimal(approvedGross),
      },
    });
    await tx.auditLog.create({
      data: {
        tenant_id: input.tenantId,
        entity_type: 'WorkshopOrder',
        entity_id: input.orderId,
        action: AuditLogAction.UPDATE,
        actor_user_id: input.actorUserId,
        actor_type: input.actorUserId
          ? AuditActorType.USER
          : AuditActorType.SYSTEM,
        source: PARTIAL_APPROVAL_AUDIT_SOURCE,
        after: {
          workshop_estimate_version_id: input.versionId,
          declined_task_ids: declinedTaskIds,
          approved_total_gross: approvedGross,
        },
      },
    });
  }

  /** Locks and loads the declined tasks; work that has already started cannot be declined any more. */
  private async loadTasks(
    tx: Prisma.TransactionClient,
    input: ApplyPartialApprovalInput,
    taskIds: string[],
  ) {
    const { tenantId, siteId, orderId } = input;
    await lockWorkshopRows({
      tx,
      tableName: 'workshop_tasks',
      tenantId,
      ids: taskIds,
      siteId,
    });
    const tasks = await tx.workshopTask.findMany({
      where: {
        id: { in: taskIds },
        tenant_id: tenantId,
        workshop_order_id: orderId,
        workshop_order: { site_id: siteId },
      },
      select: {
        ...ORDER_LINES_SELECT.tasks.select,
        status: true,
        _count: { select: { labor_entries: true } },
      },
    });
    const worked = tasks.some(
      (task) =>
        task.status === WorkshopTaskStatus.IN_PROGRESS ||
        task.status === WorkshopTaskStatus.DONE ||
        task._count.labor_entries > 0,
    );
    const issued = await tx.partsReservation.count({
      where: {
        tenant_id: tenantId,
        workshop_task_line_item: { workshop_task_id: { in: taskIds } },
        OR: [{ quantity_consumed: { gt: 0 } }, { quantity_staged: { gt: 0 } }],
      },
    });
    if (worked || issued > 0) throw alreadyStarted();
    return tasks;
  }

  private async removeLines(
    tx: Prisma.TransactionClient,
    input: ApplyPartialApprovalInput,
    tasks: Awaited<ReturnType<typeof this.loadTasks>>,
  ): Promise<void> {
    const { tenantId, siteId } = input;
    await limitOrderToApproved(
      {
        tx,
        tenantId,
        siteId,
        atp: this.atp,
        releaseReservation: (reservationId, options, client) =>
          executeReleaseReservation(
            client,
            tenantId,
            siteId,
            reservationId,
            options,
            this.atp,
            this.ledger,
          ),
      },
      // Nothing of a declined task is approved: every line the customer would pay goes.
      {
        snapshot: { lines: [] },
        currentLines: [],
        order: { tasks },
      } as unknown as Parameters<typeof limitOrderToApproved>[1],
    );
  }

  /** A declined task is closed, so no mechanic queue or completion waits for it. */
  private async closeTasks(
    tx: Prisma.TransactionClient,
    input: ApplyPartialApprovalInput,
    taskIds: string[],
  ): Promise<void> {
    const where = {
      tenant_id: input.tenantId,
      workshop_order_id: input.orderId,
    };
    // A §57a checklist goes with its declined task, as when the task is deleted (AUT-3204).
    await tx.workshopInspection.deleteMany({
      where: { ...where, workshop_task_id: { in: taskIds } },
    });
    await tx.workshopTask.updateMany({
      where: { ...where, id: { in: taskIds } },
      data: {
        status: WorkshopTaskStatus.DONE,
        customer_declined_at: input.decidedAt,
      },
    });
  }
}
