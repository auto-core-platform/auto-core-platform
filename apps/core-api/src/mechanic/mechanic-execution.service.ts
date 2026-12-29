import { orderPartPriceColumns } from '../workshop/workshop-line-pricing.js';
import { linePriceFields } from '../parts-pricing/parts-pricing.load.js';
import { PICKERL_TEMPLATE_CODE } from '../workshop/workshop-pickerl.helpers.js';
import { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import {
  findLatestMechanicFinding,
  findTasksWithAnsweredFinding,
  findSentMechanicFindingMediaIds,
} from './mechanic-latest-finding.js';
import { assertPartRequestQtyWithinLimit } from './part-request-quantity.js';
import { AtpService } from '../inventory/atp.service.js';
import { lockReservationRows } from '../workshop/workshop-task.helpers.js';
import { reserveNewPartLines } from '../workshop/workshop-line-reservation.helpers.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { syncWorkshopEstimateOverrunAfterWrite } from '../workshop/workshop-estimate-overrun-sync.js';
import {
  ConflictException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  LaborPauseReason,
  NotificationEventType,
  Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PushNotifierService } from '../push/push-notifier.service.js';
import { VehicleLedgerService } from '../vehicle-stock/vehicle-ledger.service.js';
import { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import type { MechanicQueueItemDto } from './dto/mechanic-queue-item.dto.js';
import type { MechanicTaskDetailDto } from './dto/mechanic-task-detail.dto.js';
import type { PauseTaskDto, SwitchTaskDto } from './dto/task-execution.dto.js';
import type {
  SaveDiagnosticsDto,
  SaveDiagnosticsResponseDto,
} from './dto/save-diagnostics.dto.js';
import type {
  RequestPartDto,
  RequestPartResponseDto,
} from './dto/request-part.dto.js';
import { mechanicFindingMediaPurposeFilter } from '../workshop/workshop-media-purpose.helpers.js';
import { listBlockingPartLineIds } from '../parts-requisition/parts-requisition.helpers.js';
import { buildPartRequestedNotification } from './mechanic-part-request.notification.js';
import { buildWaitingCustomerNotification } from './mechanic-waiting-customer.notification.js';
import {
  assertOrderNotCancelled,
  assertTaskAccessible,
  assertTaskAccessibleAndNotDone,
  assertTaskRecordOpen,
  mechanicSiteWhere,
} from './mechanic-task-access.js';
import {
  logMechanicAction,
  orderStatusStartedFrom,
  readOrderBeforeStart,
} from './mechanic-task-action-log.js';
import { undoMechanicAction, type UndoAction } from './mechanic-task-undo.js';
import { MechanicSiteAccessService } from './mechanic-site-access.service.js';
import { loadMechanicDayOverview } from './mechanic-day-overview.js';
import {
  ACTIVE_OR_BLOCKED_STATUSES,
  QUEUE_ORDER_STATUSES,
  buildScheduledDateFilter,
  mapToMechanicQueueItem,
  sortMechanicQueueItems,
  putActiveSiteFirst,
  mapToMechanicTaskDetail,
  sumLaborMinutes,
  type RunningTaskRecord,
} from './mechanic-queue.mapper.js';
import { LAST_PAUSE_SELECT, toLastPause } from './mechanic-last-pause.js';
import { ensureMechanicClockedIn } from './mechanic-attendance.js';
import {
  LABOR_ENTRY_ALREADY_OPEN,
  LABOR_ENTRY_NOT_FOUND,
} from './mechanic-error-codes.js';
import {
  rethrowAsRunningLaborConflict,
  runningLaborConflict,
} from './mechanic-labor-conflict.js';
import {
  closeLaborEntryAndTransitionTask,
  closeStuckLaborEntry,
  completeLaborAndTask,
  ensureOrderInProgress,
  pauseReasonToTaskStatus,
  startLaborAndTransitionTask,
  lockOrderForWorkStart,
} from './mechanic-task-transitions.js';
import {
  processVoiceNoteDraft,
  updateInspectionItems,
  updateTaskNotes,
  appendTaskNotes,
} from './mechanic-diagnostics.helpers.js';
import { assertNewLineNotBilled } from '../workshop/workshop-billed-lines.js';
import { lockRequisitionTask } from '../parts-requisition/parts-requisition-lifecycle.locking.js';
import { proposeCoreLines } from '../workshop/workshop-core-lines.js';

@Injectable()
export class MechanicExecutionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly realtimeService: DashboardRealtimeService,
    private readonly notificationOutbox: NotificationOutboxService,
    private readonly vehicleLedger: VehicleLedgerService,
    private readonly siteContext: SiteContextService,
    private readonly pushNotifier: PushNotifierService,
    private readonly atp: AtpService,
    private readonly domainEventStore: DomainEventStoreService,
    private readonly siteAccess: MechanicSiteAccessService,
  ) {}

  /**
   * Returns the active work queue for the given mechanic.
   *
   * One `findMany` against `WorkshopTask` (ADR-0014 §3.2) plus batched reads for finding answers and pauses.
   * Applies assignment-inheritance rules from ADR-0014 §2.2.
   * Returned projection excludes all customer PII and financial fields.
   */
  async getMechanicQueue(mechanicId: string): Promise<MechanicQueueItemDto[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const memberSiteIds = await this.siteAccess.memberSiteIds();

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    // AUT-3193: with several member sites every task names its site; with one nothing changes.
    const multiSite = memberSiteIds.length > 1;

    // One findMany — no row-level lookups (ADR-0014 §3.2 constraint).
    const tasks = await this.prisma.workshopTask.findMany({
      where: {
        tenant_id: tenantId,
        status: { not: WorkshopTaskStatus.DONE },
        workshop_order: {
          status: { in: QUEUE_ORDER_STATUSES },
          // AUT-4621: no work on a car the customer has.
          car_with_customer_since: null,
          ...mechanicSiteWhere(memberSiteIds),
        },
        // Scheduled-date filter: today's tasks, unscheduled tasks, or
        // carry-forward tasks that are still active/blocked.
        ...buildScheduledDateFilter(today, ACTIVE_OR_BLOCKED_STATUSES),
        // Assignment-inheritance filter (ADR-0014 §2.2):
        //   Rule 1: task.mechanic_id = mechanicId
        //   Rule 3 fallback: task has no mechanic override,
        //                    parent order is assigned to this mechanic
        OR: [
          { mechanic_id: mechanicId },
          {
            mechanic_id: null,
            workshop_order: { mechanic_id: mechanicId },
          },
        ],
      },
      include: {
        workshop_order: {
          include: {
            vehicle: true,
            bay: { select: { id: true, name: true } },
            stagingLocation: { select: { code: true } },
            site: {
              select: { timezone: true, ...(multiSite && { name: true }) },
            },
          },
        },
        bay: { select: { id: true, name: true } },
        line_items: {
          where: { type: WorkshopLineItemType.PART },
          select: {
            id: true,
            description: true,
            quantity: true,
            part_execution_status: true,
            catalog_item_id: true,
            parts_reservations: {
              select: {
                workshop_task_line_item_id: true,
                status: true,
                quantity: true,
                quantity_consumed: true,
                quantity_returned: true,
                quantity_staged: true,
              },
            },
          },
        },
        labor_entries: {
          where: { employee_id: mechanicId, ended_at: null },
          select: { started_at: true },
          orderBy: { started_at: 'desc' },
          take: 1,
        },
      },
      orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }],
    });

    const answered = await findTasksWithAnsweredFinding(
      this.prisma,
      tenantId,
      tasks.map((task) => task.id),
    );
    // AUT-3200: one batched read for all cards; the entries of colleagues explain a handover.
    const pauseEntries = tasks.length
      ? await this.prisma.laborEntry.findMany({
          where: {
            tenant_id: tenantId,
            workshop_task_id: { in: tasks.map((task) => task.id) },
          },
          select: LAST_PAUSE_SELECT,
        })
      : [];

    const items = sortMechanicQueueItems(
      tasks.map((task) => ({
        ...mapToMechanicQueueItem(task),
        findingAnswered: answered.has(task.id),
        lastPause: toLastPause(
          task.status,
          pauseEntries.filter((entry) => entry.workshop_task_id === task.id),
          mechanicId,
        ),
      })),
    );
    if (!multiSite) return items;

    const activeSiteId = await this.siteContext.findSiteId();
    const activeOrderIds = tasks
      .filter((task) => task.workshop_order.site_id === activeSiteId)
      .map((task) => task.workshop_order_id);
    return putActiveSiteFirst(items, new Set(activeOrderIds));
  }

  /** AUT-3205: planned orders and today's completed tasks, shown below the queue. */
  async getMechanicDayOverview(
    mechanicId: string,
    queue: ReadonlyArray<{ taskId: string }>,
  ) {
    return loadMechanicDayOverview(this.prisma, {
      tenantId: await this.tenantContext.getTenantId(),
      mechanicId,
      memberSiteIds: await this.siteAccess.memberSiteIds(),
      queueTaskIds: new Set(queue.map((item) => item.taskId)),
    });
  }

  /**
   * AUT-3191: order and order site of a task the mechanic may work on (same guard as the task detail, else 404).
   * Actions that live outside this service use that site instead of the session's active site.
   */
  async getMechanicTaskScope(
    mechanicId: string,
    taskId: string,
  ): Promise<{ orderId: string; siteId: string }> {
    const tenantId = await this.tenantContext.getTenantId();
    const task = await this.prisma.workshopTask.findFirst({
      where: { id: taskId, tenant_id: tenantId },
      select: {
        id: true,
        bay_id: true,
        mechanic_id: true,
        workshop_order_id: true,
        workshop_order: {
          select: { mechanic_id: true, bay_id: true, site_id: true },
        },
      },
    });
    assertTaskAccessible(
      task,
      taskId,
      mechanicId,
      await this.siteAccess.memberSiteIds(),
    );
    return {
      orderId: task.workshop_order_id,
      siteId: task.workshop_order.site_id,
    };
  }

  /**
   * Returns the restricted task-detail projection for a single task.
   *
   * Access is denied when the task is not reachable by the mechanic
   * following ADR-0014 §2.2 assignment-inheritance rules.
   */
  async getMechanicTaskDetail(
    mechanicId: string,
    taskId: string,
  ): Promise<MechanicTaskDetailDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const memberSiteIds = await this.siteAccess.memberSiteIds();

    const task = await this.prisma.workshopTask.findFirst({
      where: {
        id: taskId,
        tenant_id: tenantId,
      },
      include: {
        workshop_order: {
          include: {
            vehicle: true,
            bay: { select: { id: true, name: true } },
            stagingLocation: { select: { code: true } },
            site: {
              select: {
                timezone: true,
                ...(memberSiteIds.length > 1 && { name: true }),
              },
            },
          },
        },
        bay: { select: { id: true, name: true } },
        inspections: {
          where: {
            tenant_id: tenantId,
            inspection_template: {
              tenant_id: tenantId,
              code: PICKERL_TEMPLATE_CODE,
            },
          },
          select: { id: true },
        },
        line_items: {
          select: {
            id: true,
            type: true,
            item_no: true,
            description: true,
            requested_text: true,
            quantity: true,
            is_fixed_price: true,
            standard_aw: true,
            part_execution_status: true,
            catalog_item_id: true,
            catalog_item: { select: { unit: true } },
          },
        },
      },
    });

    assertTaskAccessible(task, taskId, mechanicId, memberSiteIds);
    assertOrderNotCancelled(task.workshop_order, taskId);

    const openLaborEntry = await this.prisma.laborEntry.findFirst({
      where: {
        tenant_id: tenantId,
        workshop_task_id: taskId,
        employee_id: mechanicId,
        ended_at: null,
      },
      select: { id: true, started_at: true },
    });
    const laborEntries = await this.prisma.laborEntry.findMany({
      where: { tenant_id: tenantId, workshop_task_id: taskId },
      select: { started_at: true, ...LAST_PAUSE_SELECT },
    });

    const runningElsewhere =
      openLaborEntry === null
        ? await this.findRunningElsewhere(tenantId, mechanicId, taskId)
        : null;

    const reservations = await this.prisma.partsReservation.findMany({
      where: {
        tenant_id: tenantId,
        workshop_task_line_item: { workshop_task_id: taskId },
      },
      select: {
        workshop_task_line_item_id: true,
        status: true,
        quantity: true,
        quantity_consumed: true,
        quantity_returned: true,
        quantity_staged: true,
      },
    });
    const blockingLineIds = listBlockingPartLineIds(
      task.line_items,
      reservations,
    );

    const latestFinding = await findLatestMechanicFinding(
      this.prisma,
      tenantId,
      taskId,
      task.workshop_order_id,
    );

    // Same scope as `MechanicFindingService.resolveAuthorizedMedia`, so the UI can show what a finding carries.
    // Every task photo counts, also a predecessor's after a handover (AUT-3208).
    const media = await this.prisma.workshopMedia.findMany({
      where: {
        tenant_id: tenantId,
        workshop_task_id: taskId,
        workshop_order_id: task.workshop_order_id,
        purpose: mechanicFindingMediaPurposeFilter(),
      },
      select: { id: true },
    });
    const sentMediaIds = await findSentMechanicFindingMediaIds(
      this.prisma,
      tenantId,
      taskId,
    );
    const sentSet = new Set(sentMediaIds);

    return {
      ...mapToMechanicTaskDetail(
        task,
        openLaborEntry !== null,
        blockingLineIds,
        {
          startedAt: openLaborEntry?.started_at ?? null,
          minutesTotal: sumLaborMinutes(laborEntries, new Date()),
        },
        runningElsewhere,
        latestFinding,
        reservations,
      ),
      mediaIds: media.map((row) => row.id).filter((id) => !sentSet.has(id)),
      sentMediaIds: media.map((row) => row.id).filter((id) => sentSet.has(id)),
      lastPause: toLastPause(task.status, laborEntries, mechanicId),
    };
  }

  /** The task the mechanic is currently clocked in on, if it is not `taskId`. */
  private async findRunningElsewhere(
    tenantId: string,
    mechanicId: string,
    taskId: string,
  ): Promise<RunningTaskRecord | null> {
    return this.prisma.laborEntry.findFirst({
      where: {
        tenant_id: tenantId,
        employee_id: mechanicId,
        ended_at: null,
        workshop_task_id: { not: taskId },
      },
      orderBy: { started_at: 'desc' },
      select: {
        started_at: true,
        workshop_task: {
          select: {
            id: true,
            title: true,
            workshop_order: {
              select: {
                order_number: true,
                vehicle: { select: { plate: true } },
              },
            },
          },
        },
      },
    });
  }

  // ─── Execution Engine ──────────────────────────────────────────────────────

  /**
   * Punch in: creates a `LaborEntry` and transitions the task to `IN_PROGRESS`.
   *
   * Returns `409 Conflict` if the mechanic already has an open `LaborEntry`
   * on a *different* task (use the switch endpoint instead).
   * ADR-0014 §4.2
   */
  async startTask(
    mechanicId: string,
    taskId: string,
    clockIn = false,
  ): Promise<MechanicTaskDetailDto> {
    const tenantId = await this.tenantContext.getTenantId();

    const task = await this.prisma.workshopTask.findFirst({
      where: { id: taskId, tenant_id: tenantId },
      include: {
        workshop_order: {
          select: { mechanic_id: true, bay_id: true, site_id: true },
        },
        bay: { select: { id: true, name: true } },
      },
    });

    assertTaskAccessibleAndNotDone(
      task,
      taskId,
      mechanicId,
      await this.siteAccess.memberSiteIds(),
    );

    // Reject if this task already has an active labor entry (already being worked on).
    const openEntryForTask = await this.prisma.laborEntry.findFirst({
      where: {
        tenant_id: tenantId,
        workshop_task_id: taskId,
        ended_at: null,
      },
      select: { id: true },
    });

    // AUT-3185: a time on this task while it is not IN_PROGRESS is stuck (the office moved the task); it never blocks.
    const stuckOnTarget =
      openEntryForTask && task.status !== WorkshopTaskStatus.IN_PROGRESS;
    if (openEntryForTask && !stuckOnTarget) {
      throw new UnprocessableEntityException({
        code: LABOR_ENTRY_ALREADY_OPEN,
        message: 'This task already has an active labor entry.',
        runningTaskId: taskId,
      });
    }

    // Reject if the mechanic has an open entry on a *different* task; they must switch.
    const openEntryElsewhere = await this.prisma.laborEntry.findFirst({
      where: { tenant_id: tenantId, employee_id: mechanicId, ended_at: null },
      select: {
        id: true,
        workshop_task_id: true,
        workshop_task: { select: { status: true } },
      },
    });

    // The same applies to the mechanic's own time on another task.
    const stuckElsewhere =
      openEntryElsewhere &&
      openEntryElsewhere.workshop_task.status !==
        WorkshopTaskStatus.IN_PROGRESS;
    if (openEntryElsewhere && !stuckElsewhere) {
      // AUT-3189: a parallel start of this task can commit after the reads above; it then answers like a running task.
      throw runningLaborConflict(taskId, openEntryElsewhere.workshop_task_id);
    }
    const stuckEntryIds = [
      ...(stuckOnTarget ? [openEntryForTask.id] : []),
      ...(stuckElsewhere ? [openEntryElsewhere.id] : []),
    ];

    const taskWasAlreadyInProgress =
      task.status === WorkshopTaskStatus.IN_PROGRESS;

    await this.prisma
      .$transaction(async (tx) => {
        await ensureMechanicClockedIn(tx, {
          tenantId,
          employeeId: mechanicId,
          clockIn,
        });
        await lockOrderForWorkStart(tx, {
          tenantId,
          siteId: task.workshop_order.site_id,
          orderId: task.workshop_order_id,
          taskIds: [taskId],
        });
        const orderBefore = await readOrderBeforeStart(
          tx,
          tenantId,
          task.workshop_order_id,
        );
        for (const openEntryId of stuckEntryIds) {
          await closeStuckLaborEntry(tx, { tenantId, openEntryId });
        }
        const startedEntryId = await startLaborAndTransitionTask(tx, {
          tenantId,
          taskId,
          mechanicId,
          taskWasAlreadyInProgress,
        });
        await logMechanicAction(
          tx,
          { tenantId, taskId },
          {
            action: 'START',
            mechanicId,
            startedEntryId,
            taskStatusBefore: task.status,
            orderStatusBefore: orderStatusStartedFrom(orderBefore.status),
            rescheduleNoticeFrom: orderBefore.rescheduleNoticeFrom,
            previous: null,
          },
        );

        // Ensure the parent order is IN_PROGRESS when work begins.
        await ensureOrderInProgress(
          tx,
          this.domainEventStore,
          tenantId,
          task.workshop_order_id,
        );
      })
      .catch((error: unknown) =>
        rethrowAsRunningLaborConflict(this.prisma, error, {
          tenantId,
          mechanicId,
          taskId,
        }),
      );

    this.emitTaskUpdated(tenantId, taskId, task.workshop_order.site_id);

    return this.getMechanicTaskDetail(mechanicId, taskId);
  }

  /**
   * The advisor notice of a task that goes to WAITING_CUSTOMER, plus the PUSH rows for the advisors who switched the
   * event on (ADR-0033). Both are written in the transaction of the pause. Returns the new PUSH rows to wake after the
   * commit.
   */
  private async writeWaitingCustomerNotices(
    tx: Prisma.TransactionClient,
    params: Parameters<typeof buildWaitingCustomerNotification>[0] & {
      siteId: string | null;
    },
  ): Promise<string[]> {
    await this.notificationOutbox.enqueueInTx(
      tx,
      buildWaitingCustomerNotification(params),
    );
    if (!params.siteId) return [];
    return this.pushNotifier.enqueueInTx(tx, {
      tenantId: params.tenantId,
      siteId: params.siteId,
      workshopOrderId: params.workshopOrderId,
      eventType: NotificationEventType.WORKSHOP_TASK_WAITING_CUSTOMER,
      occurrenceId: params.laborEntryId,
      sourceEntityType: 'WorkshopTask',
      sourceEntityId: params.taskId,
    });
  }

  /**
   * Switch task: atomically closes the mechanic's current open labor entry,
   * transitions the previous task status, opens a new labor entry for the
   * target task, and transitions the target task to `IN_PROGRESS`.
   *
   * Returns `409 Conflict` if the mechanic has no open labor entry to switch from.
   * ADR-0014 §4.2.1
   */
  async switchTask(
    mechanicId: string,
    taskId: string,
    dto: SwitchTaskDto,
  ): Promise<MechanicTaskDetailDto> {
    const tenantId = await this.tenantContext.getTenantId();

    const targetTask = await this.prisma.workshopTask.findFirst({
      where: { id: taskId, tenant_id: tenantId },
      include: {
        workshop_order: {
          select: { mechanic_id: true, bay_id: true, site_id: true },
        },
        bay: { select: { id: true, name: true } },
      },
    });

    assertTaskAccessibleAndNotDone(
      targetTask,
      taskId,
      mechanicId,
      await this.siteAccess.memberSiteIds(),
    );

    // Reject if the target task already has an active labor entry
    // (someone else is working it or a duplicate switch was issued).
    const openEntryForTarget = await this.prisma.laborEntry.findFirst({
      where: {
        tenant_id: tenantId,
        workshop_task_id: taskId,
        ended_at: null,
      },
      select: { id: true },
    });

    // AUT-3185: a time on the target while it is not IN_PROGRESS is stuck (the office moved the task); it never blocks.
    const stuckOnTarget =
      openEntryForTarget &&
      targetTask.status !== WorkshopTaskStatus.IN_PROGRESS;
    if (openEntryForTarget && !stuckOnTarget) {
      throw new UnprocessableEntityException({
        code: LABOR_ENTRY_ALREADY_OPEN,
        message: 'The target task already has an active labor entry.',
        runningTaskId: taskId,
      });
    }

    const openEntry = await this.prisma.laborEntry.findFirst({
      where: { tenant_id: tenantId, employee_id: mechanicId, ended_at: null },
      select: {
        id: true,
        workshop_task_id: true,
        workshop_task: {
          select: {
            workshop_order_id: true,
            workshop_order: { select: { site_id: true } },
          },
        },
      },
    });

    if (!openEntry) {
      throw new ConflictException({
        code: LABOR_ENTRY_NOT_FOUND,
        message:
          'No open labor entry to switch from. Use the start endpoint instead.',
      });
    }

    const previousTaskId = openEntry.workshop_task_id;
    const previousOrderId = openEntry.workshop_task.workshop_order_id;
    const previousTaskNextStatus = pauseReasonToTaskStatus(
      dto.previousPauseReason,
    );

    const targetWasAlreadyInProgress =
      targetTask.status === WorkshopTaskStatus.IN_PROGRESS;

    const pushRowIds = await this.prisma
      .$transaction(async (tx) => {
        await ensureMechanicClockedIn(tx, {
          tenantId,
          employeeId: mechanicId,
          clockIn: dto.clockIn === true,
        });
        await lockOrderForWorkStart(tx, {
          tenantId,
          siteId: targetTask.workshop_order.site_id,
          orderId: targetTask.workshop_order_id,
          taskIds: [previousTaskId, taskId],
        });
        // Close previous labor entry and transition previous task.
        const previousMoved = await closeLaborEntryAndTransitionTask(tx, {
          tenantId,
          openEntryId: openEntry.id,
          taskId: previousTaskId,
          pauseReason: dto.previousPauseReason,
          nextTaskStatus: previousTaskNextStatus,
        });
        if (stuckOnTarget) {
          await closeStuckLaborEntry(tx, {
            tenantId,
            openEntryId: openEntryForTarget.id,
          });
        }

        // Advisor notice for the shelved task, in the same transaction as its transition (only if it really moved).
        const waitingRows =
          previousMoved &&
          dto.previousPauseReason === LaborPauseReason.WAITING_CUSTOMER
            ? await this.writeWaitingCustomerNotices(tx, {
                tenantId,
                taskId: previousTaskId,
                workshopOrderId: previousOrderId,
                siteId: openEntry.workshop_task.workshop_order.site_id,
                mechanicEmployeeId: mechanicId,
                laborEntryId: openEntry.id,
              })
            : [];

        const orderBefore = await readOrderBeforeStart(
          tx,
          tenantId,
          targetTask.workshop_order_id,
        );
        // Open new labor entry and transition target task.
        const startedEntryId = await startLaborAndTransitionTask(tx, {
          tenantId,
          taskId,
          mechanicId,
          taskWasAlreadyInProgress: targetWasAlreadyInProgress,
          taskLabel: `Target task ${taskId}`,
        });
        await logMechanicAction(
          tx,
          { tenantId, taskId },
          {
            action: 'START',
            mechanicId,
            startedEntryId,
            taskStatusBefore: targetTask.status,
            orderStatusBefore: orderStatusStartedFrom(orderBefore.status),
            rescheduleNoticeFrom: orderBefore.rescheduleNoticeFrom,
            // Only a time whose task really moved is resumed; a stuck one stays closed.
            previous:
              previousMoved && previousTaskNextStatus
                ? {
                    entryId: openEntry.id,
                    taskId: previousTaskId,
                    statusBefore: WorkshopTaskStatus.IN_PROGRESS,
                    statusAfter: previousTaskNextStatus,
                  }
                : null,
          },
        );

        // Ensure the parent order is IN_PROGRESS.
        await ensureOrderInProgress(
          tx,
          this.domainEventStore,
          tenantId,
          targetTask.workshop_order_id,
        );
        return waitingRows;
      })
      .catch((error: unknown) =>
        rethrowAsRunningLaborConflict(this.prisma, error, {
          tenantId,
          mechanicId,
          taskId,
        }),
      );
    await this.pushNotifier.wakeUp(tenantId, pushRowIds);

    // Emit realtime for both the previous task and the target task.
    this.emitTaskUpdated(
      tenantId,
      previousTaskId,
      openEntry.workshop_task.workshop_order.site_id ?? undefined,
    );
    this.emitTaskUpdated(tenantId, taskId, targetTask.workshop_order.site_id);

    return this.getMechanicTaskDetail(mechanicId, taskId);
  }

  /**
   * Pause: closes the active `LaborEntry` and transitions the task status
   * based on the supplied pause reason.
   *
   * When the resulting status is `WAITING_CUSTOMER`, the advisor notice is
   * written to the notification outbox in the same transaction (AUT-356).
   * ADR-0014 §4.3
   */
  async pauseTask(
    mechanicId: string,
    taskId: string,
    dto: PauseTaskDto,
  ): Promise<MechanicTaskDetailDto> {
    const tenantId = await this.tenantContext.getTenantId();

    const task = await this.prisma.workshopTask.findFirst({
      where: { id: taskId, tenant_id: tenantId },
      include: {
        workshop_order: {
          select: { mechanic_id: true, bay_id: true, site_id: true },
        },
        bay: { select: { id: true, name: true } },
      },
    });

    assertTaskAccessible(
      task,
      taskId,
      mechanicId,
      await this.siteAccess.memberSiteIds(),
    );

    const openEntry = await this.prisma.laborEntry.findFirst({
      where: {
        tenant_id: tenantId,
        employee_id: mechanicId,
        workshop_task_id: taskId,
        ended_at: null,
      },
      select: { id: true },
    });

    if (!openEntry) {
      throw new ConflictException({
        code: LABOR_ENTRY_NOT_FOUND,
        message: 'No open labor entry found for this task.',
      });
    }

    const nextTaskStatus = pauseReasonToTaskStatus(dto.pauseReason);

    const pushRowIds = await this.prisma.$transaction(async (tx) => {
      const moved = await closeLaborEntryAndTransitionTask(tx, {
        tenantId,
        openEntryId: openEntry.id,
        taskId,
        pauseReason: dto.pauseReason,
        pauseNote:
          dto.pauseReason === LaborPauseReason.OTHER
            ? dto.pauseNote?.trim() || null
            : null,
        nextTaskStatus,
      });

      return moved && dto.pauseReason === LaborPauseReason.WAITING_CUSTOMER
        ? this.writeWaitingCustomerNotices(tx, {
            tenantId,
            taskId,
            workshopOrderId: task.workshop_order_id,
            siteId: task.workshop_order.site_id,
            mechanicEmployeeId: mechanicId,
            laborEntryId: openEntry.id,
          })
        : [];
    });
    await this.pushNotifier.wakeUp(tenantId, pushRowIds);

    this.emitTaskUpdated(tenantId, taskId, task.workshop_order.site_id);

    return this.getMechanicTaskDetail(mechanicId, taskId);
  }

  /**
   * Complete task: closes any active `LaborEntry`, transitions the task to
   * `DONE`, and optionally completes the parent order when all tasks are done.
   * ADR-0014 §4.4
   */
  async completeTask(
    mechanicId: string,
    taskId: string,
  ): Promise<MechanicTaskDetailDto> {
    const tenantId = await this.tenantContext.getTenantId();

    const task = await this.prisma.workshopTask.findFirst({
      where: { id: taskId, tenant_id: tenantId },
      include: {
        workshop_order: {
          select: {
            mechanic_id: true,
            bay_id: true,
            site_id: true,
          },
        },
        bay: { select: { id: true, name: true } },
      },
    });

    assertTaskAccessibleAndNotDone(
      task,
      taskId,
      mechanicId,
      await this.siteAccess.memberSiteIds(),
    );

    const openEntry = await this.prisma.laborEntry.findFirst({
      where: {
        tenant_id: tenantId,
        employee_id: mechanicId,
        workshop_task_id: taskId,
        ended_at: null,
      },
      select: { id: true },
    });

    const orderId = task.workshop_order_id;

    // AUT-2624: completing the last task never mails the customer; the advisor chooses that explicitly.
    await this.prisma.$transaction(async (tx) => {
      const completion = await completeLaborAndTask(
        tx,
        this.vehicleLedger,
        this.domainEventStore,
        {
          tenantId,
          siteId: task.workshop_order.site_id ?? '',
          taskId,
          orderId,
          openEntryId: openEntry?.id ?? null,
        },
      );
      await logMechanicAction(
        tx,
        { tenantId, taskId },
        {
          action: 'COMPLETE',
          mechanicId,
          taskStatusBefore: task.status,
          closedEntryId: openEntry?.id ?? null,
          ...completion,
        },
      );
    });

    this.emitTaskUpdated(tenantId, taskId, task.workshop_order.site_id);

    return this.getMechanicTaskDetail(mechanicId, taskId);
  }

  /**
   * AUT-3209: takes back the last start (or switch) or completion of the task within a few seconds:
   * a wrong start discards its time and resumes the earlier one, a completion reopens task and order.
   */
  async undoTaskAction(
    mechanicId: string,
    taskId: string,
    action: UndoAction,
  ): Promise<MechanicTaskDetailDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const { orderId, siteId } = await this.getMechanicTaskScope(
      mechanicId,
      taskId,
    );
    const changedTaskIds = await this.prisma.$transaction((tx) =>
      undoMechanicAction(tx, this.domainEventStore, {
        tenantId,
        siteId,
        orderId,
        taskId,
        mechanicId,
        action,
      }),
    );
    for (const changedTaskId of changedTaskIds) {
      this.emitTaskUpdated(tenantId, changedTaskId, siteId);
    }
    return this.getMechanicTaskDetail(mechanicId, taskId);
  }

  // ─── Diagnostics ──────────────────────────────────────────────────────────

  /**
   * Debounced auto-save for mechanic notes and inspection checklist values.
   *
   * All payload fields are optional; the client sends whatever changed during
   * the 750 ms debounce window (ADR-0014 §5.1).
   *
   * - `mechanicNotes` is persisted to `WorkshopTask.mechanic_notes`.
   * - `inspectionItems` are upserted into the specified `WorkshopInspection`.
   */
  async saveDiagnostics(
    mechanicId: string,
    taskId: string,
    dto: SaveDiagnosticsDto,
  ): Promise<SaveDiagnosticsResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();

    const task = await this.prisma.workshopTask.findFirst({
      where: { id: taskId, tenant_id: tenantId },
      select: {
        id: true,
        bay_id: true,
        mechanic_id: true,
        mechanic_notes: true,
        workshop_order: {
          select: { mechanic_id: true, bay_id: true, site_id: true },
        },
      },
    });

    assertTaskAccessible(
      task,
      taskId,
      mechanicId,
      await this.siteAccess.memberSiteIds(),
    );

    await this.prisma.$transaction(async (tx) => {
      // Same task lock as completing and invoicing, so a save cannot slip past them.
      await lockRequisitionTask(tx, tenantId, taskId);
      await assertTaskRecordOpen(tx, tenantId, taskId);

      let acceptedDraftText: string | null = null;
      if (dto.voiceNoteDraftId) {
        acceptedDraftText = await processVoiceNoteDraft(
          tx,
          tenantId,
          taskId,
          mechanicId,
          dto.voiceNoteDraftId,
        );
      }

      if (dto.mechanicNotes !== undefined) {
        await updateTaskNotes(
          tx,
          tenantId,
          taskId,
          dto.mechanicNotes,
          dto.expectedMechanicNotes,
        );
      } else if (acceptedDraftText !== null) {
        await appendTaskNotes(tx, tenantId, taskId, acceptedDraftText);
      }

      // Upsert inspection item values when provided.
      if (
        dto.inspectionId &&
        dto.inspectionItems &&
        dto.inspectionItems.length > 0
      ) {
        await updateInspectionItems(
          tx,
          tenantId,
          taskId,
          dto.inspectionId,
          dto.inspectionItems,
        );
      }
    });

    this.emitTaskUpdated(tenantId, taskId, task.workshop_order.site_id);

    // Re-fetch the latest notes for the response.
    const updated = await this.prisma.workshopTask.findFirst({
      where: { id: taskId, tenant_id: tenantId },
      select: { id: true, mechanic_notes: true },
    });

    return {
      taskId,
      mechanicNotes: updated?.mechanic_notes ?? null,
    } satisfies SaveDiagnosticsResponseDto;
  }

  // ─── Parts Requisition ─────────────────────────────────────────────────────

  /** Notifies parts staff, reserves stock for a catalog part and queues the push; returns the push row ids. */
  private async afterPartRequested(
    tx: Prisma.TransactionClient,
    params: {
      created: {
        id: string;
        type: WorkshopLineItemType;
        catalog_item_id: string | null;
        item_no: string;
        quantity: Prisma.Decimal;
        part_execution_status: WorkshopPartLineExecutionStatus | null;
      };
      tenantId: string;
      taskId: string;
      orderId: string;
      siteId: string | null;
      mechanicId: string;
      qty: number;
      catalogLinked: boolean;
    },
  ): Promise<string[]> {
    const { created, tenantId, taskId, orderId, siteId, mechanicId } = params;
    await this.notificationOutbox.enqueueInTx(
      tx,
      buildPartRequestedNotification({
        tenantId,
        taskId,
        workshopOrderId: orderId,
        lineItemId: created.id,
        mechanicEmployeeId: mechanicId,
        itemNo: created.item_no,
        qty: params.qty,
        catalogLinked: params.catalogLinked,
      }),
    );
    if (!siteId) {
      return [];
    }
    // A requested catalog part holds an OPEN ON_HAND reservation from the start when the site has the stock.
    await reserveNewPartLines(
      tx,
      this.atp,
      lockReservationRows,
      tenantId,
      siteId,
      [created],
    );
    // Advisors and parts clerks who switched the event on get a push (ADR-0033).
    return this.pushNotifier.enqueueInTx(tx, {
      tenantId,
      siteId,
      workshopOrderId: orderId,
      eventType: NotificationEventType.WORKSHOP_PART_REQUESTED,
      occurrenceId: created.id,
      sourceEntityType: 'WorkshopTaskLineItem',
      sourceEntityId: created.id,
    });
  }

  /**
   * Creates a part request line (`WorkshopTaskLineItem` of type PART). A part number that is a
   * catalog article of the tenant links the line (`PENDING_PICK`); otherwise it is `REQUESTED`. Parts staff are notified.
   *
   * Stock is NOT deducted by this operation.  Free-text lines skip catalog
   * pick/staging; parts staff handle sourcing and pricing in back office.
   *
   * Cost and pricing fields are intentionally excluded from the DTO;
   * mechanics must not see or set financial data (ADR-0014 §6.3, §8.2).
   */
  async requestPart(
    mechanicId: string,
    taskId: string,
    dto: RequestPartDto,
  ): Promise<RequestPartResponseDto> {
    assertPartRequestQtyWithinLimit(dto.qty);
    const tenantId = await this.tenantContext.getTenantId();

    const task = await this.prisma.workshopTask.findFirst({
      where: { id: taskId, tenant_id: tenantId },
      select: {
        id: true,
        bay_id: true,
        status: true,
        mechanic_id: true,
        workshop_order_id: true,
        workshop_order: {
          select: { mechanic_id: true, bay_id: true, site_id: true },
        },
      },
    });

    assertTaskAccessibleAndNotDone(
      task,
      taskId,
      mechanicId,
      await this.siteAccess.memberSiteIds(),
    );

    const itemNo = (dto.itemNo ?? '').trim();
    // Tenant-scoped lookup: a part number that is a catalog article links the line, so price, stock
    // and picking run as for any catalog line. Anything else stays a requested free-text line.
    const catalogItem = itemNo
      ? await this.prisma.catalogItem.findFirst({
          where: {
            tenant_id: tenantId,
            sku: { equals: itemNo, mode: 'insensitive' },
            superseded_by_id: null,
          },
          select: { id: true, sku: true, name: true },
        })
      : null;

    let pushRowIds: string[] = [];
    const lineItem = await this.prisma.$transaction(async (tx) => {
      // Same task lock as issuing an invoice, so a request cannot slip past it.
      await lockRequisitionTask(tx, tenantId, taskId);
      await assertTaskRecordOpen(tx, tenantId, taskId);
      await assertNewLineNotBilled(tx, tenantId, taskId);
      // An editor still holding the old version must get the conflict, not drop the requested part.
      await tx.workshopTask.updateMany({
        where: { id: taskId, tenant_id: tenantId },
        data: { line_items_version: { increment: 1 } },
      });
      const created = await tx.workshopTaskLineItem.create({
        data: {
          tenant_id: tenantId,
          workshop_task_id: taskId,
          type: WorkshopLineItemType.PART,
          part_execution_status: catalogItem
            ? WorkshopPartLineExecutionStatus.PENDING_PICK
            : WorkshopPartLineExecutionStatus.REQUESTED,
          item_no: catalogItem?.sku ?? itemNo,
          description: catalogItem?.name ?? dto.description,
          // A catalog hit renames the line: keep what the mechanic wrote (AUT-2309).
          requested_text: catalogItem ? dto.description : null,
          quantity: new Prisma.Decimal(dto.qty),
          catalog_item_id: catalogItem?.id ?? null,
          // Mechanics never set or see prices (ADR-0014 §6.3): catalog lines take the catalog price,
          // free-text lines stay at zero until parts staff price them in the back office.
          ...(catalogItem
            ? await orderPartPriceColumns(
                tx,
                {
                  tenantId,
                  siteId: task.workshop_order.site_id,
                  orderId: task.workshop_order_id,
                  taskId,
                },
                catalogItem.id,
              )
            : { unit_price: new Prisma.Decimal(0), ...linePriceFields() }),
        },
        select: {
          id: true,
          type: true,
          catalog_item_id: true,
          item_no: true,
          description: true,
          quantity: true,
          part_execution_status: true,
        },
      });
      if (catalogItem) {
        await proposeCoreLines(tx, { tenantId, lineIds: [created.id] });
      }
      pushRowIds = await this.afterPartRequested(tx, {
        created,
        tenantId,
        taskId,
        orderId: task.workshop_order_id,
        siteId: task.workshop_order.site_id,
        mechanicId,
        qty: dto.qty,
        catalogLinked: catalogItem != null,
      });
      return created;
    });
    await this.pushNotifier.wakeUp(tenantId, pushRowIds);

    // The Prisma dashboard-realtime extension emits WORKSHOP_TASK_LINE_ITEM CREATED
    // automatically for this create; no manual emit is needed.

    // The new part line changes the estimate lines, so an overrun is recorded now (AUT-355).
    // Read in the order's site, which can differ from the active site (AUT-2705).
    const orderSiteId = task.workshop_order.site_id;
    await syncWorkshopEstimateOverrunAfterWrite(
      this.prisma,
      { getSiteId: () => Promise.resolve(orderSiteId) },
      tenantId,
      task.workshop_order_id,
    );

    return {
      id: lineItem.id,
      itemNo: lineItem.item_no,
      description: lineItem.description,
      qty: Number(lineItem.quantity),
      partExecutionStatus: lineItem.part_execution_status,
    } satisfies RequestPartResponseDto;
  }

  // ─── Shared Event Emitters ─────────────────────────────────────────────────

  /** Site-scoped (ADR-0022): only sockets in the order's site room receive it. */
  private emitTaskUpdated(
    tenantId: string,
    taskId: string,
    siteId?: string,
  ): void {
    this.realtimeService.emitEntityUpdated(tenantId, {
      type: 'WORKSHOP_TASK',
      action: 'UPDATED',
      entityId: taskId,
      ...(siteId ? { siteId } : {}),
    });
  }
}
