import { ConflictException, Inject, Injectable } from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  Prisma,
  WorkshopOrderStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import { releaseNoticesForDeletedTask } from '../vehicle/vehicle-notice-order-completion.js';
import { VehicleLedgerService } from '../vehicle-stock/vehicle-ledger.service.js';
import { takeBackDeclinedTasks } from './workshop-declined-task.helpers.js';
import { assertEstimateApprovedOrAcknowledged } from './workshop-estimate-approval-gate.js';
import { deriveOrderStatus } from './workshop-order.helpers.js';
import { requireSafetyDefectAnswer } from './workshop-safety-defect.js';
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
import {
  applyDerivedOrderStatusWithStockPrep,
  lockWorkshopRows,
} from './workshop-task.helpers.js';

export const PARTIAL_APPROVAL_AUDIT_SOURCE =
  'workshop-estimate-partial-approval';

export type PartialApproval = {
  declinedTaskIds: string[];
  /** The tasks the sent estimate offered. */
  offeredTaskIds: string[];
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
  /** False when the whole estimate was declined. */
  approved: boolean;
  /** The advisor who recorded it; null for the customer's own link. */
  actorUserId: string | null;
};

/** What the customer approves, checked against the sent estimate; a decline of the whole version selects nothing. */
export function partialApprovalOf(
  snapshot: WorkshopEstimateSnapshot | null,
  declinedKeys: readonly string[] | undefined,
): PartialApproval {
  const offeredTaskIds = [
    ...new Set(snapshot?.lines.flatMap((line) => line.task_id ?? []) ?? []),
  ];
  if (!snapshot || !declinedKeys?.length) {
    return {
      offeredTaskIds,
      declinedTaskIds: [],
      approvedGross: snapshot?.totals.total_gross ?? '0.00',
    };
  }
  const declinedTaskIds = resolveDeclinedTaskIds(snapshot, declinedKeys);
  return {
    offeredTaskIds,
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
 * The version keeps the choice, and the vehicle shows the declined work from it. A later approval of a declined task
 * makes it open work again.
 */
@Injectable()
export class WorkshopEstimatePartialApprovalService {
  constructor(
    @Inject(AtpService) private readonly atp: AtpService,
    @Inject(LedgerService) private readonly ledger: LedgerService,
    @Inject(DomainEventStoreService)
    private readonly domainEventStore: DomainEventStoreService,
    @Inject(VehicleLedgerService)
    private readonly vehicleLedger: VehicleLedgerService,
  ) {}

  async applyInTx(
    tx: Prisma.TransactionClient,
    input: ApplyPartialApprovalInput,
  ): Promise<void> {
    if (!input.approved) return;
    const { declinedTaskIds, offeredTaskIds } = input.selection;
    const reopened = await takeBackDeclinedTasks(tx, {
      tenantId: input.tenantId,
      orderId: input.orderId,
      taskIds: offeredTaskIds.filter((id) => !declinedTaskIds.includes(id)),
      status: WorkshopTaskStatus.NOT_STARTED,
    });
    if (declinedTaskIds.length > 0) await this.declineTasks(tx, input);
    if (reopened > 0 || declinedTaskIds.length > 0) {
      await this.updateOrderStatus(tx, input, reopened > 0);
    }
  }

  private async declineTasks(
    tx: Prisma.TransactionClient,
    input: ApplyPartialApprovalInput,
  ): Promise<void> {
    const { declinedTaskIds, approvedGross } = input.selection;
    const tasks = await this.loadTasks(tx, input, declinedTaskIds);
    await this.removeLines(tx, input, tasks);
    await this.closeTasks(tx, input, declinedTaskIds);
    for (const taskId of declinedTaskIds) {
      await releaseNoticesForDeletedTask(
        tx,
        input.tenantId,
        input.orderId,
        taskId,
      );
    }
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

  /**
   * Completes the order when only declined work was left open, and reopens a completed one that got work back. A
   * completion that still needs an answer from the office is left to the office; the customer's decision stands.
   */
  private async updateOrderStatus(
    tx: Prisma.TransactionClient,
    input: ApplyPartialApprovalInput,
    reopened: boolean,
  ): Promise<void> {
    const { tenantId, siteId, orderId } = input;
    const order = await tx.workshopOrder.findFirstOrThrow({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      select: { status: true, car_with_customer_since: true },
    });
    const tasks = await tx.workshopTask.findMany({
      where: {
        tenant_id: tenantId,
        workshop_order_id: orderId,
        customer_declined_at: null,
      },
      select: { status: true },
    });
    const next = deriveOrderStatus(
      tasks.map((task) => task.status),
      order.status,
    );
    const completes = next === WorkshopOrderStatus.COMPLETED;
    const reopens = reopened && order.status === WorkshopOrderStatus.COMPLETED;
    if (completes) {
      if (order.car_with_customer_since) return;
      if (!(await this.completionGatesPass(tx, input))) return;
    } else if (!reopens) {
      return;
    }
    await applyDerivedOrderStatusWithStockPrep(this.vehicleLedger, {
      tx,
      tenantId,
      siteId,
      orderId,
      nextOrderStatus: next,
      domainEventStore: this.domainEventStore,
    });
  }

  private async completionGatesPass(
    tx: Prisma.TransactionClient,
    { tenantId, orderId }: ApplyPartialApprovalInput,
  ): Promise<boolean> {
    try {
      await assertEstimateApprovedOrAcknowledged(tx, { tenantId, orderId });
      await requireSafetyDefectAnswer(tx, {
        tenantId,
        orderId,
        answer: undefined,
        actorUserId: () => Promise.resolve(null),
      });
      return true;
    } catch (error) {
      if (error instanceof ConflictException) return false;
      throw error;
    }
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
        customer_declined_at: true,
        _count: { select: { labor_entries: true } },
      },
    });
    const worked = tasks.some(
      (task) =>
        task.status === WorkshopTaskStatus.IN_PROGRESS ||
        (task.status === WorkshopTaskStatus.DONE &&
          !task.customer_declined_at) ||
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
