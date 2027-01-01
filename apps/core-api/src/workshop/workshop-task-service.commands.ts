import { AuditService } from '../audit/audit.service.js';
import { assertTaskReleaseCreditAcknowledged } from './workshop-credit-limit.js';
import { assertLineTaxRatesAllowed } from './workshop-line-tax-rate.helpers.js';
import { syncStandardFees } from '../standard-fee/standard-fee.sync.js';
import { releaseNoticesForDeletedTask } from '../vehicle/vehicle-notice-order-completion.js';
import { syncWorkshopEstimateOverrunAfterWrite } from './workshop-estimate-overrun-sync.js';
import { Inject, Injectable } from '@nestjs/common';
import { type Prisma, WorkshopTaskStatus } from '@prisma/client';
import { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import { AtpService } from '../inventory/atp.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { VehicleLedgerService } from '../vehicle-stock/vehicle-ledger.service.js';
import type { CreateWorkshopTaskDto } from './dto/create-workshop-task.dto.js';
import type { UpdateWorkshopTaskDto } from './dto/update-workshop-task.dto.js';
import type { ReplaceWorkshopTaskLineItemsDto } from './dto/replace-workshop-task-line-items.dto.js';
import { listDeductionAccounts } from './workshop-deduction-line.js';
import { PartsRequisitionService } from '../parts-requisition/parts-requisition.service.js';
import { NotificationCloudTasksService } from '../notifications/notification-cloud-tasks.service.js';
import { wakeUpAfterCommit } from './workshop-estimate-email-queue.js';
import { WorkshopIntakeService } from './workshop-intake.service.js';
import { WorkshopOrderReadyEmailService } from './workshop-order-ready-email.service.js';
import { assertOrderLineSumWithinCap } from './workshop-line-total-cap.js';
import {
  lockAllTasksOfOrder,
  lockTasksForStandardFees,
} from './workshop-order-tasks-lock.js';
import {
  assertDiscountsWithinLines,
  assertOneDiscountKind,
} from './workshop-line-discount.js';
import { assertWorkshopTaskWriteRole } from './workshop-task-scope.js';
import {
  previewPayerChange,
  syncPayerLaborRates,
  undoPayerChange,
} from './workshop-payer-prices.js';
import type { PreviewWorkshopPayerChangeDto } from './dto/workshop-payer-prices.dto.js';
import {
  applyDerivedOrderStatusWithStockPrep,
  executeLineItemReplacement,
  executeTaskCreation,
  executeTaskDeletion,
  executeTaskUpdateTransaction,
  findTaskAndAssertEditable,
  lockWorkshopRows,
  handleTaskLineItemsError,
  recalculateAndApplyOrderStatus,
  validateCatalogItemIds,
  validateLaborOperationIds,
  validateTaskForLineItemReplacement,
  type TaskFromFinding,
} from './workshop-task.helpers.js';
import {
  copyWorkshopTaskLine,
  reorderWorkshopTaskLines,
  reorderWorkshopTasks,
} from './workshop-line-sort.js';
import {
  confirmWorkshopLineFitment,
  setWorkshopLineFreeOfCharge,
} from './workshop-line-marks.js';
import { replaceRepricingMovedLines } from './workshop-line-payer-reprice.js';
import { WORKSHOP_LINE_ITEM_ORDER } from './workshop-line-item-order.js';

export type WorkshopTaskServiceDeps = {
  prisma: PrismaService;
  tenantContext: TenantContextService;
  siteContext: SiteContextService;
  vehicleLedger: VehicleLedgerService;
  orders: WorkshopIntakeService;
  partsReservations: PartsRequisitionService;
  readyEmail: WorkshopOrderReadyEmailService;
  wakeUps: NotificationCloudTasksService;
  atp: AtpService;
  domainEventStore: DomainEventStoreService;
  auditService: AuditService;
};

async function applyDerivedOrderStatus(
  deps: WorkshopTaskServiceDeps,
  input: {
    tx: import('@prisma/client').Prisma.TransactionClient;
    tenantId: string;
    siteId: string;
    orderId: string;
    nextOrderStatus: import('@prisma/client').WorkshopOrderStatus;
    /** True only when the advisor explicitly chose the ready email for this completion (AUT-2624); never a default. */
    notifyCustomer?: boolean;
  },
): Promise<{ applied: boolean; queuedOutboxId: string | null }> {
  let queuedOutboxId: string | null = null;
  const applied = await applyDerivedOrderStatusWithStockPrep(
    deps.vehicleLedger,
    { ...input, domainEventStore: deps.domainEventStore },
    async (tx, tenantId, siteId, orderId) => {
      if (input.notifyCustomer !== true) return;
      queuedOutboxId = await deps.readyEmail.onOrderCompletedInTx(tx, {
        tenantId,
        siteId,
        orderId,
        occurredAt: new Date(),
        explicit: true,
      });
    },
  );
  return { applied, queuedOutboxId: applied ? queuedOutboxId : null };
}

async function resolveScopedContext(deps: WorkshopTaskServiceDeps) {
  const [tenantId, siteId] = await Promise.all([
    deps.tenantContext.getTenantId(),
    deps.siteContext.getSiteId(),
  ]);
  return { tenantId, siteId };
}

export type CreateTaskOptions = {
  fromRecall?: boolean;
  fromFinding?: TaskFromFinding;
};

export async function runWorkshopTaskCreate(
  deps: WorkshopTaskServiceDeps,
  orderId: string,
  dto: CreateWorkshopTaskDto,
  options: CreateTaskOptions = {},
) {
  assertWorkshopTaskWriteRole(deps.tenantContext, 'Creating workshop tasks');
  const { tenantId, siteId } = await resolveScopedContext(deps);
  const { task, queuedOutboxId } = await deps.prisma.$transaction(
    async (tx) => {
      if (options.fromFinding) {
        // Before the new task, whose insert already holds the order row.
        await lockAllTasksOfOrder(tx, { tenantId, orderId });
        // The order cannot be closed between the check and the insert.
        await lockWorkshopRows({
          tx,
          tableName: 'workshop_orders',
          tenantId,
          ids: [orderId],
        });
      }
      const { order, task, nextOrderStatus } = await executeTaskCreation({
        tx,
        tenantId,
        siteId,
        orderId,
        dto,
        fromRecall: options.fromRecall,
        fromFinding: options.fromFinding,
      });

      let queuedOutboxId: string | null = null;
      if (nextOrderStatus !== order.status) {
        ({ queuedOutboxId } = await applyDerivedOrderStatus(deps, {
          tx,
          tenantId,
          siteId,
          orderId,
          nextOrderStatus,
        }));
      }

      return {
        task,
        queuedOutboxId,
      };
    },
  );
  if (queuedOutboxId) {
    await wakeUpAfterCommit(deps.wakeUps, queuedOutboxId, tenantId);
  }
  return {
    ...task,
    done: task.status === WorkshopTaskStatus.DONE,
    lineItems: [],
  };
}

export async function runWorkshopTaskUpdate(
  deps: WorkshopTaskServiceDeps,
  orderId: string,
  taskId: string,
  dto: UpdateWorkshopTaskDto,
) {
  assertWorkshopTaskWriteRole(deps.tenantContext, 'Updating workshop tasks');
  const { tenantId, siteId } = await resolveScopedContext(deps);
  const authUser = deps.tenantContext.getAuthenticatedUser?.();
  const queuedOutboxId = await deps.prisma.$transaction(async (tx) => {
    let outboxId: string | null = null;
    await lockTasksForStandardFees(tx, { tenantId, orderId });
    await assertTaskReleaseCreditAcknowledged({
      tx,
      tenantId,
      siteId,
      orderId,
      taskId,
      dto,
      firebaseUid: authUser?.userId,
      auditService: deps.auditService,
    });
    await executeTaskUpdateTransaction({
      tx,
      tenantId,
      siteId,
      orderId,
      taskId,
      dto,
      actor: {
        userId: authUser?.userId,
        email: authUser?.email,
        role: authUser?.role,
      },
      applyDerivedStatus: async (t, ten, ord, next) => {
        const outcome = await applyDerivedOrderStatus(deps, {
          tx: t,
          tenantId: ten,
          siteId,
          orderId: ord,
          nextOrderStatus: next,
          notifyCustomer: dto.notifyCustomer,
        });
        outboxId = outcome.queuedOutboxId;
        return outcome.applied;
      },
    });
    // A changed cost bearer decides whether the task's work carries a fee (AUT-4070).
    await syncStandardFees(tx, { tenantId, siteId, orderId });
    return outboxId;
  });
  if (queuedOutboxId) {
    await wakeUpAfterCommit(deps.wakeUps, queuedOutboxId, tenantId);
  }

  return deps.orders.findOne(orderId);
}

export async function runWorkshopPayerChangePreview(
  deps: WorkshopTaskServiceDeps,
  orderId: string,
  taskId: string,
  dto: PreviewWorkshopPayerChangeDto,
) {
  assertWorkshopTaskWriteRole(deps.tenantContext, 'Updating workshop tasks');
  const { tenantId, siteId } = await resolveScopedContext(deps);
  await validateTaskForLineItemReplacement({
    prisma: deps.prisma,
    tenantId,
    siteId,
    orderId,
    taskId,
  });
  return deps.prisma.$transaction((tx) =>
    previewPayerChange(tx, { tenantId, siteId, orderId, taskId }, dto),
  );
}

export async function runWorkshopPayerChangeUndo(
  deps: WorkshopTaskServiceDeps,
  orderId: string,
  taskId: string,
  changeId: string,
) {
  assertWorkshopTaskWriteRole(deps.tenantContext, 'Updating workshop tasks');
  const { tenantId, siteId } = await resolveScopedContext(deps);
  await deps.prisma.$transaction(async (tx) => {
    await lockTasksForStandardFees(tx, { tenantId, orderId });
    await lockWorkshopRows({
      tx,
      tableName: 'workshop_tasks',
      tenantId,
      ids: [taskId],
      siteId,
    });
    await findTaskAndAssertEditable({
      prisma: tx,
      tenantId,
      siteId,
      orderId,
      taskId,
    });
    await undoPayerChange(tx, { tenantId, siteId, orderId, taskId }, changeId);
    await syncStandardFees(tx, { tenantId, siteId, orderId });
  });
  return deps.orders.findOne(orderId);
}

export async function runWorkshopTaskDelete(
  deps: WorkshopTaskServiceDeps,
  orderId: string,
  taskId: string,
) {
  assertWorkshopTaskWriteRole(deps.tenantContext, 'Deleting workshop tasks');
  const { tenantId, siteId } = await resolveScopedContext(deps);
  const queuedOutboxId = await deps.prisma.$transaction(async (tx) => {
    await lockTasksForStandardFees(tx, { tenantId, orderId });
    await releaseNoticesForDeletedTask(tx, tenantId, orderId, taskId);
    await executeTaskDeletion({ tx, tenantId, siteId, orderId, taskId });
    await syncStandardFees(tx, { tenantId, siteId, orderId });
    let outboxId: string | null = null;
    await recalculateAndApplyOrderStatus({
      tx,
      tenantId,
      orderId,
      applyDerivedStatus: async (t, ten, ord, next) => {
        const outcome = await applyDerivedOrderStatus(deps, {
          tx: t,
          tenantId: ten,
          siteId,
          orderId: ord,
          nextOrderStatus: next,
        });
        outboxId = outcome.queuedOutboxId;
        return outcome.applied;
      },
      siteId,
      addsWork: false,
    });
    return outboxId;
  });
  if (queuedOutboxId) {
    await wakeUpAfterCommit(deps.wakeUps, queuedOutboxId, tenantId);
  }

  return deps.orders.findOne(orderId);
}

export async function runWorkshopTaskLineItemReplacement(
  deps: WorkshopTaskServiceDeps,
  orderId: string,
  taskId: string,
  dto: ReplaceWorkshopTaskLineItemsDto,
) {
  assertWorkshopTaskWriteRole(deps.tenantContext, 'Modifying task line items');
  const { tenantId, siteId } = await resolveScopedContext(deps);
  await validateTaskForLineItemReplacement({
    prisma: deps.prisma,
    tenantId,
    siteId,
    orderId,
    taskId,
  });
  assertOneDiscountKind(dto.items);
  await validateLaborOperationIds(deps.prisma, tenantId, dto.items);
  await validateCatalogItemIds(deps.prisma, tenantId, dto.items);
  await assertLineTaxRatesAllowed(
    deps.prisma,
    tenantId,
    siteId,
    taskId,
    dto.items,
  );
  try {
    await deps.prisma.$transaction(async (tx) => {
      await assertOrderLineSumWithinCap(tx, {
        tenantId,
        siteId,
        orderId,
        taskId,
        items: dto.items,
      });
      await replaceRepricingMovedLines(
        tx,
        { tenantId, siteId, orderId, taskId },
        dto.items,
        () =>
          executeLineItemReplacement({
            tx,
            tenantId,
            siteId,
            taskId,
            dto,
            atp: deps.atp,
            releaseReservation: (reservationId, options, client) =>
              deps.partsReservations.releaseReservation(
                reservationId,
                options,
                client,
              ),
          }),
      );
      await syncPayerLaborRates(tx, { tenantId, siteId, orderId });
      await assertDiscountsWithinLines(tx, tenantId, taskId);
      await syncStandardFees(tx, { tenantId, siteId, orderId });
    });
  } catch (error) {
    handleTaskLineItemsError(error);
  }

  return deps.orders.findOne(orderId);
}

/** AUT-4061, AUT-4775: a change of order, a copied or a marked line, under the role, site and overrun rules of line writes. */
async function runSortedWrite(
  deps: WorkshopTaskServiceDeps,
  orderId: string,
  action: string,
  write: (
    tx: Prisma.TransactionClient,
    scope: { tenantId: string; siteId: string; orderId: string },
  ) => Promise<void>,
) {
  assertWorkshopTaskWriteRole(deps.tenantContext, action);
  const { tenantId, siteId } = await resolveScopedContext(deps);
  await deps.prisma.$transaction((tx) =>
    write(tx, { tenantId, siteId, orderId }),
  );
  await syncWorkshopEstimateOverrunAfterWrite(
    deps.prisma,
    deps.siteContext,
    tenantId,
    orderId,
  );
  return deps.orders.findOne(orderId);
}

export type NewTaskWithLines = {
  title: string;
  items: ReplaceWorkshopTaskLineItemsDto['items'];
};

/**
 * AUT-3893: several new tasks with their lines in one transaction, so a refused line leaves neither a task nor a
 * reservation behind. Returns the task ids in the order given.
 */
export async function runWorkshopTasksWithLinesCreate(
  deps: WorkshopTaskServiceDeps,
  orderId: string,
  tasks: NewTaskWithLines[],
): Promise<string[]> {
  assertWorkshopTaskWriteRole(deps.tenantContext, 'Creating workshop tasks');
  const { tenantId, siteId } = await resolveScopedContext(deps);
  const allItems = tasks.flatMap((task) => task.items);
  await validateLaborOperationIds(deps.prisma, tenantId, allItems);
  await validateCatalogItemIds(deps.prisma, tenantId, allItems);
  try {
    return await deps.prisma.$transaction(
      async (tx) => {
        // Before the first new task, whose insert already holds the order row.
        await lockAllTasksOfOrder(tx, { tenantId, orderId });
        const taskIds: string[] = [];
        for (const { title, items } of tasks) {
          const { order, task, nextOrderStatus } = await executeTaskCreation({
            tx,
            tenantId,
            siteId,
            orderId,
            dto: { title },
          });
          if (nextOrderStatus !== order.status) {
            await applyDerivedOrderStatus(deps, {
              tx,
              tenantId,
              siteId,
              orderId,
              nextOrderStatus,
            });
          }
          const scope = { tx, tenantId, siteId, taskId: task.id };
          await assertOrderLineSumWithinCap(tx, { ...scope, orderId, items });
          await executeLineItemReplacement({
            ...scope,
            dto: { expectedLineItemsVersion: 0, items },
            atp: deps.atp,
            releaseReservation: (reservationId, options, client) =>
              deps.partsReservations.releaseReservation(
                reservationId,
                options,
                client,
              ),
          });
          taskIds.push(task.id);
        }
        await syncPayerLaborRates(tx, { tenantId, siteId, orderId });
        await syncStandardFees(tx, { tenantId, siteId, orderId });
        return taskIds;
      },
      { timeout: 30_000 },
    );
  } catch (error) {
    return handleTaskLineItemsError(error);
  }
}

@Injectable()
export class WorkshopTaskService {
  constructor(
    @Inject(PrismaService) private prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(VehicleLedgerService)
    private readonly vehicleLedger: VehicleLedgerService,
    private readonly orders: WorkshopIntakeService,
    private readonly partsReservations: PartsRequisitionService,
    private readonly readyEmail: WorkshopOrderReadyEmailService,
    private readonly wakeUps: NotificationCloudTasksService,
    @Inject(AtpService) private readonly atp: AtpService,
    private readonly domainEventStore: DomainEventStoreService,
    private readonly auditService: AuditService,
  ) {}

  async listForMcp(input: { page: number; pageSize: number }) {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const where = {
      tenant_id: tenantId,
      workshop_order: { is: { tenant_id: tenantId, site_id: siteId } },
    };
    const skip = (input.page - 1) * input.pageSize;
    const [data, total] = await Promise.all([
      this.prisma.workshopTask.findMany({
        where,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        skip,
        take: input.pageSize,
        select: {
          id: true,
          workshop_order_id: true,
          title: true,
          status: true,
          line_items_version: true,
          line_items: {
            select: {
              id: true,
              type: true,
              item_no: true,
              description: true,
              quantity: true,
              unit_price: true,
              catalog_item_id: true,
            },
            orderBy: WORKSHOP_LINE_ITEM_ORDER,
          },
        },
      }),
      this.prisma.workshopTask.count({ where }),
    ]);
    return {
      data,
      meta: { total, page: input.page, page_size: input.pageSize },
    };
  }

  async listDeductionAccounts() {
    return listDeductionAccounts(
      this.prisma,
      await this.tenantContext.getTenantId(),
    );
  }

  createTask(
    orderId: string,
    dto: CreateWorkshopTaskDto,
    options?: CreateTaskOptions,
  ) {
    return runWorkshopTaskCreate(this.deps(), orderId, dto, options);
  }

  updateTask(orderId: string, taskId: string, dto: UpdateWorkshopTaskDto) {
    return runWorkshopTaskUpdate(this.deps(), orderId, taskId, dto);
  }

  previewPayerChange(
    orderId: string,
    taskId: string,
    dto: PreviewWorkshopPayerChangeDto,
  ) {
    return runWorkshopPayerChangePreview(this.deps(), orderId, taskId, dto);
  }

  undoPayerChange(orderId: string, taskId: string, changeId: string) {
    return runWorkshopPayerChangeUndo(this.deps(), orderId, taskId, changeId);
  }

  createTasksWithLines(orderId: string, tasks: NewTaskWithLines[]) {
    return runWorkshopTasksWithLinesCreate(this.deps(), orderId, tasks);
  }

  reorderTasks(orderId: string, taskIds: string[]) {
    return runSortedWrite(this.deps(), orderId, 'Sorting tasks', (tx, scope) =>
      reorderWorkshopTasks(tx, scope, taskIds),
    );
  }

  reorderTaskLines(orderId: string, taskId: string, lineIds: string[]) {
    return runSortedWrite(this.deps(), orderId, 'Sorting lines', (tx, scope) =>
      reorderWorkshopTaskLines(tx, { ...scope, taskId }, lineIds),
    );
  }

  copyTaskLine(orderId: string, taskId: string, lineId: string) {
    return runSortedWrite(this.deps(), orderId, 'Copying a line', (tx, scope) =>
      copyWorkshopTaskLine(tx, this.atp, { ...scope, taskId }, lineId),
    );
  }

  setLineFreeOfCharge(
    orderId: string,
    taskId: string,
    lineId: string,
    freeOfCharge: boolean,
  ) {
    return runSortedWrite(this.deps(), orderId, 'Marking a line', (tx, scope) =>
      setWorkshopLineFreeOfCharge(
        tx,
        { ...scope, taskId, lineId },
        freeOfCharge,
      ),
    );
  }

  confirmLineFitment(
    orderId: string,
    taskId: string,
    lineId: string,
    itemNo: string,
  ) {
    return runSortedWrite(
      this.deps(),
      orderId,
      'Checking a part',
      (tx, scope) =>
        confirmWorkshopLineFitment(tx, { ...scope, taskId, lineId }, itemNo),
    );
  }

  deleteTask(orderId: string, taskId: string) {
    return runWorkshopTaskDelete(this.deps(), orderId, taskId);
  }

  async replaceTaskLineItems(
    orderId: string,
    taskId: string,
    dto: ReplaceWorkshopTaskLineItemsDto,
  ) {
    const result = await runWorkshopTaskLineItemReplacement(
      this.deps(),
      orderId,
      taskId,
      dto,
    );
    // The lines changed, so an overrun against the approved estimate is recorded now (AUT-355).
    await syncWorkshopEstimateOverrunAfterWrite(
      this.prisma,
      this.siteContext,
      await this.tenantContext.getTenantId(),
      orderId,
    );
    return result;
  }

  private deps(): WorkshopTaskServiceDeps {
    return {
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
      vehicleLedger: this.vehicleLedger,
      orders: this.orders,
      partsReservations: this.partsReservations,
      readyEmail: this.readyEmail,
      wakeUps: this.wakeUps,
      atp: this.atp,
      domainEventStore: this.domainEventStore,
      auditService: this.auditService,
    };
  }
}
