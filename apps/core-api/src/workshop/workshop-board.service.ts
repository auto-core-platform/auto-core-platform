import { PLANNABLE_WHERE } from '../employee/employee-plannable.js';
import { AuditService } from '../audit/audit.service.js';
import {
  assertWorkshopCreditAcknowledged,
  CREDIT_LIMIT_OPEN_STATUSES,
} from './workshop-credit-limit.js';
import { applyShare, loadProductiveShares } from './workshop-capacity.share.js';
import { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import { appendWorkshopOrderRescheduledIfMoved } from './workshop-domain-event.helpers.js';
import {
  Inject,
  BadRequestException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AssignBoardDto } from './dto/assign-board.dto.js';
import { PartsStatus } from './dto/board-response.dto.js';
import {
  ORDER_ESTIMATE_STATE_INCLUDE,
  orderEstimateState,
} from './workshop-order-estimate-state.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  InvoiceStatus,
  LaborPauseReason,
  WorkshopOrderStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import {
  assertAssignableBoardResources,
  currentScheduleSelect,
  resolveSiteToday,
  targetHoursForDay,
  worksAtSite,
} from './workshop-board-assign.helpers.js';
import {
  plannedLaborHoursOf,
  plannedLaborHoursOnDay,
} from './workshop-capacity.helpers.js';
import {
  addIsoDays,
  formatLocalDate,
  isValidIsoDate,
} from './workshop-planner.time.js';
import {
  ACTIVE_ORDER_STATUSES,
  BOARD_TIME_ZONE,
  boardActiveScope,
  endOfBoardDayUtc,
} from './workshop-board-scope.js';
import { findMissingPartLineIds } from './workshop-missing-parts.js';
import { loadBoardWeek } from './workshop-board-week.js';
import { WorkshopSettingsService } from './workshop-settings.service.js';
import { WorkshopScheduleService } from './workshop-schedule.service.js';
import {
  canReadBoardAttendance,
  loadBoardPresence,
  type BoardPresence,
} from './workshop-board-presence.helpers.js';
import {
  applyBoardHandover,
  assertHandoverConfirmed,
  findRunningBoardWork,
  NO_RUNNING_BOARD_WORK,
  WORKSHOP_BOARD_ERROR_CODES,
} from './workshop-board-handover.helpers.js';
import { isWarrantyOrder } from './workshop-board-warranty.js';
import {
  boardInvoiceState,
  boardPickupWhere,
} from './workshop-board-pickup.helpers.js';
import { invoiceBalanceSelect } from '../finance/receivables/invoice-balance.js';
import { loadInformedAtByOrder } from './workshop-board-informed.helpers.js';
import {
  assertBoardStateUnchanged,
  expectedBoardStateWhere,
} from './workshop-board-expected-state.helpers.js';
import { linePriceResponseFields } from './workshop-line-pricing.js';
import { boardNextStepOf } from './workshop-board-next-step.helpers.js';
import {
  findDoubleBookedOrderIds,
  findMechanicOverlaps,
} from './workshop-board-overlap.helpers.js';
import { WORKSHOP_TASK_ORDER } from './workshop-line-item-order.js';

/** Cap for the "ready for pickup" list so a backlog of uncollected orders cannot bloat the board payload. */
const COMPLETED_BOARD_LIMIT = 50;

const STARTED_TASK_STATUSES: WorkshopTaskStatus[] = [
  WorkshopTaskStatus.IN_PROGRESS,
  WorkshopTaskStatus.PAUSED,
  WorkshopTaskStatus.WAITING_PARTS,
  WorkshopTaskStatus.WAITING_CUSTOMER,
];

type BoardPartLine = {
  id: string;
  item_no: string;
  quantity: unknown;
  part_execution_status: string | null;
};

function partLinesOf<L extends { type: string }>(order: {
  tasks: Array<{ line_items: L[] }>;
}): L[] {
  return order.tasks.flatMap((t) =>
    t.line_items.filter((li) => li.type === 'PART'),
  );
}

/**
 * The open lines an order without a tote still waits for. Once a part was issued, the tote is released
 * (AUT-4436): only lines that can still be picked or requested count, not free-text lines without a status.
 */
function linesAwaitingPick(
  partLines: BoardPartLine[],
  open: BoardPartLine[],
): BoardPartLine[] {
  if (!partLines.some((li) => li.part_execution_status === 'CONSUMED')) {
    return open;
  }
  return open.filter((li) => li.part_execution_status !== null);
}

/**
 * Parts state of an order (AUT-1873). SHORTAGE: a part is missing (`findMissingPartLineIds`, AUT-4742) or an already
 * staged line exceeds the stock at the staging location. WAITING: parts are there but not picked yet. Free lines
 * without a catalog article cannot be checked and are no shortage. Cancelled and consumed lines are ignored.
 */
function computeBoardPartsStatus(
  partLines: BoardPartLine[],
  stagingLocationId: string | null,
  catalogIdBySku: Map<string, string>,
  stockMap: Map<string, number>,
  missingLineIds: ReadonlySet<string>,
): { partsStatus: PartsStatus; partsAffectedLineItemIds: string[] } {
  if (partLines.length === 0) {
    return { partsStatus: PartsStatus.NO_PARTS, partsAffectedLineItemIds: [] };
  }
  const open = partLines.filter(
    (li) =>
      li.part_execution_status !== 'CANCELLED' &&
      li.part_execution_status !== 'CONSUMED',
  );
  if (open.length === 0) {
    // Everything cancelled or already consumed: nothing left to pick or to miss.
    return { partsStatus: PartsStatus.NO_PARTS, partsAffectedLineItemIds: [] };
  }
  const missing = open.filter((li) => missingLineIds.has(li.id));
  if (missing.length > 0) {
    return {
      partsStatus: PartsStatus.SHORTAGE,
      partsAffectedLineItemIds: missing.map((li) => li.id),
    };
  }
  if (!stagingLocationId) {
    const awaiting = linesAwaitingPick(partLines, open);
    return {
      partsStatus:
        awaiting.length > 0 ? PartsStatus.WAITING : PartsStatus.READY,
      partsAffectedLineItemIds: awaiting.map((li) => li.id),
    };
  }
  const short = open.filter((li) => {
    const catalogItemId = catalogIdBySku.get(li.item_no);
    if (!catalogItemId) return false;
    const qty = stockMap.get(`${stagingLocationId}:${catalogItemId}`) ?? 0;
    return qty < Number(li.quantity);
  });
  // Short in the tote but on the shelf: it only waits to be picked (AUT-4742).
  const toPick = short.filter(
    (li) => li.part_execution_status === 'PENDING_PICK',
  );
  if (toPick.length === short.length && toPick.length > 0) {
    return {
      partsStatus: PartsStatus.WAITING,
      partsAffectedLineItemIds: toPick.map((li) => li.id),
    };
  }
  return {
    partsStatus: short.length > 0 ? PartsStatus.SHORTAGE : PartsStatus.READY,
    partsAffectedLineItemIds: short.map((li) => li.id),
  };
}

@Injectable()
export class WorkshopBoardService {
  constructor(
    @Inject(PrismaService) private prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    private readonly domainEventStore: DomainEventStoreService,
    @Inject(WorkshopSettingsService)
    private readonly settingsService: WorkshopSettingsService,
    @Inject(WorkshopScheduleService)
    private readonly scheduleService: WorkshopScheduleService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async getBoardResources(date?: string) {
    if (date !== undefined && !isValidIsoDate(date)) {
      throw new BadRequestException('date must be a valid YYYY-MM-DD date');
    }
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);

    // Schedule version and weekday of the viewed board day (default today).
    const siteToday = await resolveSiteToday(this.prisma, tenantId, siteId);
    const today = date ? new Date(`${date}T00:00:00.000Z`) : siteToday;
    const [candidates, bays] = await Promise.all([
      this.prisma.employee.findMany({
        where: {
          tenant_id: tenantId,
          is_active: true,
          ...PLANNABLE_WHERE,
        },
        orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
        select: {
          id: true,
          name: true,
          role: true,
          is_active: true,
          sort_order: true,
          workSchedules: currentScheduleSelect(today),
        },
      }),
      this.prisma.bay.findMany({
        where: { tenant_id: tenantId, site_id: siteId, is_active: true },
        orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true, is_active: true, sort_order: true },
      }),
    ]);

    const mechanics = candidates.filter((m) =>
      worksAtSite(m.workSchedules, siteId),
    );
    const shareOf = await loadProductiveShares(this.prisma, tenantId);

    const presence = await loadBoardPresence(
      this.prisma,
      tenantId,
      mechanics.map((m) => m.id),
      today,
      // Gate of the team clock reads (hr.attendance.read, ADMINS): SALES and DEMO only learn about leave.
      // Clock events describe the present, so on another board day only the leave of that day is reported.
      canReadBoardAttendance(this.tenantContext.getAuthenticatedUser()?.role) &&
        today.getTime() === siteToday.getTime(),
    );

    return {
      mechanics: mechanics.map((m) => ({
        id: m.id,
        name: m.name,
        role: m.role,
        isActive: m.is_active,
        sortOrder: m.sort_order,
        ...(presence.get(m.id) as BoardPresence),
        targetHoursOnDay: applyShare(
          targetHoursForDay(m.workSchedules, today),
          shareOf(m, today.toISOString().slice(0, 10)),
        ),
      })),
      bays: bays.map((b) => ({
        id: b.id,
        name: b.name,
        isActive: b.is_active,
        sortOrder: b.sort_order,
      })),
    };
  }

  /**
   * Orders for one board day: appointments up to the end of that day (today and overdue), everything already on the
   * floor and unplanned orders. Later appointments are left out. `includeDone` (status view) also returns orders
   * finished on that day, never the history, except cars still in the yard: those come only via `completed` (pickup section).
   */
  async getBoardActive(date?: string, includeDone = false) {
    const day = date ?? formatLocalDate(new Date(), BOARD_TIME_ZONE);
    if (!isValidIsoDate(day)) {
      throw new BadRequestException('date must be a valid YYYY-MM-DD date');
    }
    const dayEnd = endOfBoardDayUtc(day);
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);

    const activeScope = boardActiveScope(dayEnd);
    const scope = includeDone
      ? {
          OR: [
            activeScope,
            {
              // Pickup-section orders are excluded: they come via `completed`.
              NOT: boardPickupWhere(),
              OR: [
                { status: WorkshopOrderStatus.INVOICED },
                {
                  status: WorkshopOrderStatus.COMPLETED,
                  invoices: {
                    some: { status: { not: InvoiceStatus.CANCELLED } },
                  },
                },
              ],
              updatedAt: {
                gte: endOfBoardDayUtc(addIsoDays(day, -1)),
                lt: dayEnd,
              },
            },
          ],
        }
      : activeScope;

    // Query 1: all active workshop orders with their tasks and line items
    const orders = await this.prisma.workshopOrder.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        ...scope,
      },
      include: {
        ...ORDER_ESTIMATE_STATE_INCLUDE,
        customer: true,
        vehicle: true,
        tasks: {
          orderBy: WORKSHOP_TASK_ORDER,
          include: {
            line_items: {
              include: {
                labor_operation: false,
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    // Collect all staging location IDs that have PART line items
    const stagingLocationIds = [
      ...new Set(
        orders
          .map((o) => o.staging_location_id)
          .filter((id): id is string => !!id),
      ),
    ];

    // Query 2: bulk-fetch inventory stock for all relevant staging locations
    const stockRecords =
      stagingLocationIds.length > 0
        ? await this.prisma.inventoryStock.findMany({
            where: {
              tenant_id: tenantId,
              site_id: siteId,
              location_id: { in: stagingLocationIds },
            },
            select: {
              location_id: true,
              catalog_item_id: true,
              quantity_on_hand: true,
            },
          })
        : [];

    // Build pre-fetched map: "locationId:catalogItemId" -> quantity
    const stockMap = new Map<string, number>();
    for (const record of stockRecords) {
      const key = `${record.location_id}:${record.catalog_item_id}`;
      stockMap.set(key, Number(record.quantity_on_hand));
    }

    // We also need catalog items to map SKU -> catalogItemId for line items
    const allSkus = [
      ...new Set(orders.flatMap((o) => partLinesOf(o).map((li) => li.item_no))),
    ];

    const catalogItems =
      allSkus.length > 0
        ? await this.prisma.catalogItem.findMany({
            where: { tenant_id: tenantId, sku: { in: allSkus } },
            select: { id: true, sku: true },
          })
        : [];

    const catalogIdBySku = new Map(catalogItems.map((c) => [c.sku, c.id]));

    const week = await loadBoardWeek(
      this.prisma,
      this.settingsService,
      tenantId,
      siteId,
    );

    // Query 4: labor entries for the shown tasks (open = running, latest closed = pause reason)
    const taskIds = orders.flatMap((o) => o.tasks.map((t) => t.id));
    const laborEntries =
      taskIds.length > 0
        ? await this.prisma.laborEntry.findMany({
            where: {
              tenant_id: tenantId,
              workshop_task_id: { in: taskIds },
            },
            orderBy: { started_at: 'desc' },
            select: {
              workshop_task_id: true,
              started_at: true,
              ended_at: true,
              pause_reason: true,
              pause_note: true,
              employee: { select: { name: true } },
            },
          })
        : [];
    const runningByTask = new Map<
      string,
      { startedAt: Date; mechanicName: string }
    >();
    const pauseByTask = new Map<
      string,
      { reason: LaborPauseReason | null; note: string | null }
    >();
    for (const entry of laborEntries) {
      // Entries are newest first: the first one per task wins.
      if (entry.ended_at === null) {
        if (!runningByTask.has(entry.workshop_task_id)) {
          runningByTask.set(entry.workshop_task_id, {
            startedAt: entry.started_at,
            mechanicName: entry.employee.name,
          });
        }
      } else if (!pauseByTask.has(entry.workshop_task_id)) {
        pauseByTask.set(entry.workshop_task_id, {
          reason: entry.pause_reason,
          note: entry.pause_note,
        });
      }
    }

    const doubleBooked = await findDoubleBookedOrderIds(
      {
        db: this.prisma,
        tenantId,
        siteId,
        statuses: ACTIVE_ORDER_STATUSES,
      },
      orders,
    );

    const missingLineIds = await findMissingPartLineIds(
      this.prisma,
      tenantId,
      siteId,
      orders,
    );

    // Compute partsStatus in-memory
    const data = orders.map((order) => {
      const { partsStatus, partsAffectedLineItemIds } = computeBoardPartsStatus(
        partLinesOf(order),
        order.staging_location_id,
        catalogIdBySku,
        stockMap,
        missingLineIds,
      );

      const openOnDay = plannedLaborHoursOnDay(order, week, day);

      return {
        id: order.id,
        orderNumber: order.order_number,
        status: order.status,
        priority: order.priority,
        purpose: order.purpose,
        reportedIssue: order.reported_issue,
        isWarranty: isWarrantyOrder(order.tasks),
        customer: order.customer
          ? {
              id: order.customer.id,
              type: order.customer.type,
              firstName: order.customer.first_name,
              lastName: order.customer.last_name,
              companyName: order.customer.company_name,
            }
          : null,
        vehicle: {
          id: order.vehicle.id,
          make: order.vehicle.make,
          model: order.vehicle.model,
          year: order.vehicle.year,
          plate: order.vehicle.plate,
        },
        mechanicId: order.mechanic_id,
        mechanicOverlap: doubleBooked.has(order.id),
        bayId: order.bay_id,
        stagingLocationId: order.staging_location_id,
        partsStatus,
        partsAffectedLineItemIds,
        estimateState: orderEstimateState(order),
        nextStep: boardNextStepOf(order),
        plannedLaborHours: plannedLaborHoursOf(order.tasks),
        plannedLaborHoursOnDay: openOnDay.hours,
        mechanicHoursOnDay: openOnDay.byMechanic,
        tasks: order.tasks.map((task) => ({
          id: task.id,
          title: task.title,
          status: task.status,
          mechanicId: task.mechanic_id,
          runningSince: runningByTask.get(task.id)?.startedAt ?? null,
          runningMechanicName: runningByTask.get(task.id)?.mechanicName ?? null,
          // OTHER / AUTO_SHIFT_CLOSE / ATTENDANCE_PUNCH pauses leave the task IN_PROGRESS, so the
          // reason of the newest closed entry counts whenever nobody is clocked in.
          pauseReason:
            STARTED_TASK_STATUSES.includes(task.status) &&
            !runningByTask.has(task.id)
              ? (pauseByTask.get(task.id)?.reason ?? null)
              : null,
          pauseNote:
            STARTED_TASK_STATUSES.includes(task.status) &&
            !runningByTask.has(task.id)
              ? (pauseByTask.get(task.id)?.note ?? null)
              : null,
          lineItems: task.line_items.map((li) => ({
            id: li.id,
            type: li.type,
            itemNo: li.item_no,
            description: li.description,
            quantity: Number(li.quantity),
            unitPrice: Number(li.unit_price),
            ...linePriceResponseFields(li),
            partExecutionStatus: li.part_execution_status,
            catalogItemId: catalogIdBySku.get(li.item_no) ?? null,
          })),
        })),
        scheduledStartAt: order.scheduled_start_at,
        scheduledEndAt: order.scheduled_end_at,
        carWithCustomer: Boolean(order.car_with_customer_since),
        pickupPromisedAt: order.pickup_promised_at,
        createdAt: order.createdAt,
        updatedAt: order.updatedAt,
      };
    });

    const completed = await this.getPickupOrders(tenantId, siteId);

    return { data, completed };
  }

  /**
   * Finished orders of the site whose car was not handed over yet ("ready for pickup"). Kept apart
   * from the draggable `data` list: they cannot be assigned. `completedAt` is the last order
   * update, the closest available stamp of the COMPLETED transition. Independent of the board day
   * filter on purpose: it is the current yard status, not a day plan.
   */
  private async getPickupOrders(tenantId: string, siteId: string) {
    const orders = await this.prisma.workshopOrder.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        ...boardPickupWhere(),
      },
      select: {
        id: true,
        order_number: true,
        status: true,
        invoices: {
          where: { tenant_id: tenantId },
          select: {
            ...invoiceBalanceSelect(tenantId),
            status: true,
            fully_credited_at: true,
          },
        },
        updatedAt: true,
        pickup_promised_at: true,
        customer: {
          select: {
            id: true,
            type: true,
            first_name: true,
            last_name: true,
            company_name: true,
          },
        },
        vehicle: {
          select: {
            id: true,
            make: true,
            model: true,
            year: true,
            plate: true,
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: COMPLETED_BOARD_LIMIT,
    });
    const informedAt = await loadInformedAtByOrder(
      this.prisma,
      { tenantId, siteId },
      orders.map((order) => order.id),
    );

    return orders.map((order) => ({
      id: order.id,
      orderNumber: order.order_number,
      customer: order.customer
        ? {
            id: order.customer.id,
            type: order.customer.type,
            firstName: order.customer.first_name,
            lastName: order.customer.last_name,
            companyName: order.customer.company_name,
          }
        : null,
      vehicle: order.vehicle,
      status: order.status,
      invoiceState: boardInvoiceState(order.invoices),
      completedAt: order.updatedAt,
      pickupPromisedAt: order.pickup_promised_at,
      informedAt: informedAt.get(order.id) ?? null,
    }));
  }

  async assignBoard(dto: AssignBoardDto) {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);

    const order = await this.prisma.workshopOrder.findFirst({
      where: { id: dto.orderId, tenant_id: tenantId, site_id: siteId },
      select: {
        id: true,
        status: true,
        mechanic_id: true,
        bay_id: true,
        scheduled_start_at: true,
        scheduled_end_at: true,
      },
    });

    if (!order) {
      throw new NotFoundException({
        code: WORKSHOP_BOARD_ERROR_CODES.ORDER_NOT_FOUND,
        message: `Workshop order ${dto.orderId} not found`,
      });
    }

    if (!ACTIVE_ORDER_STATUSES.includes(order.status)) {
      throw new UnprocessableEntityException({
        code: WORKSHOP_BOARD_ERROR_CODES.ORDER_NOT_ACTIVE,
        message: `Cannot assign resources to an order in terminal status ${order.status}`,
      });
    }

    await assertAssignableBoardResources({
      tx: this.prisma,
      tenantId,
      siteId,
      mechanicId: dto.mechanicId,
      bayId: dto.bayId,
    });

    const mechanicChanges =
      dto.mechanicId !== undefined && dto.mechanicId !== order.mechanic_id;
    let bayNextBookedAt: Date | null = null;
    // The running-work lookup, the update and the event share one transaction, so labor time started in between is not missed and the event commits with the write.
    await this.prisma.$transaction(async (tx) => {
      const stateCheck = {
        tenantId,
        siteId,
        orderId: order.id,
        expected: dto,
      };
      // Before the handover question: a stale caller must not be asked to hand over someone else's assignment.
      await assertBoardStateUnchanged(tx, stateCheck);
      const running = mechanicChanges
        ? await findRunningBoardWork(tx, tenantId, order.id)
        : NO_RUNNING_BOARD_WORK;
      assertHandoverConfirmed(running, dto.handover);
      // AUT-4907: giving a released order a mechanic releases its work.
      if (
        mechanicChanges &&
        dto.mechanicId &&
        CREDIT_LIMIT_OPEN_STATUSES.includes(order.status)
      ) {
        await assertWorkshopCreditAcknowledged({
          tx,
          tenantId,
          siteId,
          orderId: order.id,
          reason: dto.creditLimitReason,
          firebaseUid: this.tenantContext.getAuthenticatedUser()?.userId,
          auditService: this.auditService,
        });
      }
      if (dto.handover) {
        await applyBoardHandover(tx, {
          tenantId,
          handover: dto.handover,
          running,
          previousMechanicId: order.mechanic_id,
        });
      }
      if (dto.bayId && dto.bayId !== order.bay_id) {
        ({ nextBookedAt: bayNextBookedAt } =
          await this.scheduleService.assertBayFreeForOrder({
            tx,
            orderId: order.id,
            bayId: dto.bayId,
          }));
      }
      // Single-row update. Without an expected state it is last-write-wins (per ADR-0013);
      // with one, the condition keeps a concurrent change from being overwritten.
      const updateResult = await tx.workshopOrder.updateMany({
        where: {
          id: dto.orderId,
          tenant_id: tenantId,
          site_id: siteId,
          AND: expectedBoardStateWhere(dto),
        },
        data: {
          ...(dto.mechanicId !== undefined && { mechanic_id: dto.mechanicId }),
          ...(dto.bayId !== undefined && { bay_id: dto.bayId }),
        },
      });

      if (updateResult.count === 0) {
        await assertBoardStateUnchanged(tx, stateCheck);
        throw new NotFoundException({
          code: WORKSHOP_BOARD_ERROR_CODES.ORDER_NOT_FOUND,
          message: `Workshop order ${dto.orderId} not found`,
        });
      }

      await appendWorkshopOrderRescheduledIfMoved(tx, this.domainEventStore, {
        tenantId,
        siteId,
        orderId: dto.orderId,
        previous: {
          bayId: order.bay_id,
          startAt: order.scheduled_start_at,
          endAt: order.scheduled_end_at,
        },
        current: {
          bayId: dto.bayId !== undefined ? dto.bayId : order.bay_id,
          startAt: order.scheduled_start_at,
          endAt: order.scheduled_end_at,
        },
      });
    });

    const updated = await this.prisma.workshopOrder.findFirstOrThrow({
      where: { id: dto.orderId, tenant_id: tenantId, site_id: siteId },
      select: {
        id: true,
        order_number: true,
        status: true,
        mechanic_id: true,
        bay_id: true,
        staging_location_id: true,
        updatedAt: true,
      },
    });

    const mechanicOverlaps = mechanicChanges
      ? await findMechanicOverlaps(
          {
            db: this.prisma,
            tenantId,
            siteId,
            statuses: ACTIVE_ORDER_STATUSES,
          },
          {
            id: order.id,
            mechanic_id: updated.mechanic_id,
            scheduled_start_at: order.scheduled_start_at,
            scheduled_end_at: order.scheduled_end_at,
          },
        )
      : [];

    return {
      id: updated.id,
      orderNumber: updated.order_number,
      status: updated.status,
      mechanicId: updated.mechanic_id,
      bayId: updated.bay_id,
      stagingLocationId: updated.staging_location_id,
      updatedAt: updated.updatedAt,
      /** Set when an order without its own appointment got a bay that is booked later today (AUT-3749). */
      bayNextBookedAt,
      /** The new mechanic's other appointments at the same time (AUT-3754). */
      mechanicOverlaps,
    };
  }
}
