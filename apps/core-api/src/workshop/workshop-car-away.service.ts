import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditLogAction,
  EmployeeRole,
  LoanerBookingStatus,
  WorkshopOrderStatus,
  type Prisma,
  type WorkshopOrderVisit,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CarArrivalDto,
  CarAwayStateDto,
  CarAwayUndoDto,
  CarAwayVisitDto,
  TakeCarAwayDto,
} from './dto/workshop-car-away.dto.js';
import { appendWorkshopOrderRescheduledIfMoved } from './workshop-domain-event.helpers.js';
import {
  assertBackOfficeRole,
  resolveActorUserId,
  resolveEstimateScope,
  type EstimateScope,
} from './workshop-estimate-scope.js';
import { advanceVehicleMileage } from './workshop-odometer.helpers.js';
import { findMissingPartLineIds } from './workshop-missing-parts.js';
import { WorkshopScheduleService } from './workshop-schedule.service.js';

export const WORKSHOP_CAR_AWAY_AUDIT_SOURCE = 'workshop-order-car-away';

export const WORKSHOP_CAR_AWAY_CODES = {
  NOT_IN_PROGRESS: 'WORKSHOP_CAR_AWAY_NOT_IN_PROGRESS',
  ALREADY_AWAY: 'WORKSHOP_CAR_AWAY_ALREADY',
  NOT_AWAY: 'WORKSHOP_CAR_NOT_AWAY',
  TIME_RUNNING: 'WORKSHOP_CAR_AWAY_TIME_RUNNING',
  MANAGER_REQUIRED: 'WORKSHOP_CAR_AWAY_MANAGER_REQUIRED',
  LOANER_ANSWER_REQUIRED: 'WORKSHOP_CAR_AWAY_LOANER_ANSWER_REQUIRED',
  ODOMETER_LOWER: 'WORKSHOP_CAR_ARRIVAL_ODOMETER_LOWER',
} as const;

const PLAN_SELECT = {
  id: true,
  status: true,
  vehicle_id: true,
  bay_id: true,
  mechanic_id: true,
  scheduled_start_at: true,
  scheduled_end_at: true,
  car_with_customer_since: true,
  bay: { select: { name: true } },
  mechanic: { select: { name: true } },
} as const;

type PlanOrder = Prisma.WorkshopOrderGetPayload<{ select: typeof PLAN_SELECT }>;

function conflict(code: string, message: string, extra: object = {}) {
  return new ConflictException({ code, message, ...extra });
}

function notAway() {
  return conflict(
    WORKSHOP_CAR_AWAY_CODES.NOT_AWAY,
    'The car is not with the customer.',
  );
}

function iso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function toVisitDto(visit: WorkshopOrderVisit): CarAwayVisitDto {
  return {
    id: visit.id,
    plannedStartAt: iso(visit.planned_start_at),
    plannedEndAt: iso(visit.planned_end_at),
    bayName: visit.bay_name,
    mechanicName: visit.mechanic_name,
    leftAt: visit.left_at.toISOString(),
    leftOdometer: visit.left_odometer,
    reason: visit.reason,
    reasonNote: visit.reason_note,
    takenBy: visit.taken_by,
    drivable: visit.drivable,
    safetyNote: visit.safety_note,
    managerReason: visit.manager_reason,
    loanerReturns: visit.loaner_returns,
    returnedAt: iso(visit.returned_at),
    returnedOdometer: visit.returned_odometer,
    odometerLowerReason: visit.odometer_lower_reason,
    newDamageNote: visit.new_damage_note,
  };
}

/** AUT-4621: the customer takes the car along, comes back for the rest, or the departure is undone. */
@Injectable()
export class WorkshopCarAwayService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(DomainEventStoreService)
    private readonly domainEventStore: DomainEventStoreService,
    @Inject(WorkshopScheduleService)
    private readonly scheduleService: WorkshopScheduleService,
  ) {}

  async getState(orderId: string): Promise<CarAwayStateDto> {
    const scope = await this.scope('Viewing the visits of an order');
    const order = await this.prisma.workshopOrder.findFirst({
      where: this.orderWhere(scope, orderId),
      select: {
        car_with_customer_since: true,
        scheduled_start_at: true,
        tasks: {
          where: { tenant_id: scope.tenantId },
          select: {
            status: true,
            line_items: {
              where: { tenant_id: scope.tenantId },
              select: { id: true, type: true, part_execution_status: true },
            },
          },
        },
        visits: {
          where: { tenant_id: scope.tenantId },
          orderBy: { left_at: 'asc' },
        },
        loaner_bookings: {
          where: {
            tenant_id: scope.tenantId,
            status: LoanerBookingStatus.HANDED_OVER,
          },
          select: { id: true },
        },
      },
    });
    if (!order) throw new NotFoundException('Workshop order not found');
    const call =
      order.car_with_customer_since !== null &&
      order.scheduled_start_at === null;
    const missing = call
      ? await findMissingPartLineIds(
          this.prisma,
          scope.tenantId,
          scope.siteId,
          [{ id: orderId, tasks: order.tasks }],
        )
      : new Set<string>();
    return {
      carWithCustomerSince: iso(order.car_with_customer_since),
      loanerOut: order.loaner_bookings.length > 0,
      callCustomer: call && missing.size === 0,
      visits: order.visits.map(toVisitDto),
    };
  }

  /** Frees bay and mechanic; the order stays open. Running time entries must be stopped first. */
  async takeAway(
    orderId: string,
    dto: TakeCarAwayDto,
  ): Promise<CarAwayStateDto> {
    const scope = await this.scope('Recording that the customer takes the car');
    const actorUserId = await this.actor(scope);
    if (!dto.drivable) await this.assertWorkshopManager(scope, actorUserId);
    await this.prisma.$transaction(async (tx) => {
      const order = await this.readPlan(tx, scope, orderId);
      assertCanLeave(order);
      const leftAt = new Date();
      await this.claimDeparture(tx, scope, order, leftAt);
      await this.assertNoRunningTime(tx, scope, orderId);
      const loanerReturns = await this.loanerAnswer(tx, scope, orderId, dto);
      await tx.workshopOrderVisit.create({
        data: {
          ...departureData(order, dto, leftAt),
          tenant_id: scope.tenantId,
          confirmed_by_user_id: actorUserId,
          loaner_returns: loanerReturns,
        },
      });
      await advanceVehicleMileage(
        tx,
        scope.tenantId,
        order.vehicle_id,
        dto.odometer,
      );
      await this.recordMove(tx, scope, orderId, order, {
        bayId: null,
        startAt: null,
        endAt: null,
      });
      await this.recordAudit(tx, orderId, actorUserId, {
        before: { car_with_customer_since: null },
        after: {
          car_with_customer_since: leftAt.toISOString(),
          drivable: dto.drivable,
          reason: dto.reason,
        },
      });
    });
    return this.getState(orderId);
  }

  /** Short check-in of the car's return; estimate and signature stay as they are. */
  async recordArrival(
    orderId: string,
    dto: CarArrivalDto,
  ): Promise<CarAwayStateDto> {
    const scope = await this.scope('Recording the arrival of the car');
    const actorUserId = await this.actor(scope);
    await this.prisma.$transaction(async (tx) => {
      const order = await this.readPlan(tx, scope, orderId);
      const since = order.car_with_customer_since;
      if (!since) throw notAway();
      const visit = await this.openVisit(tx, scope, orderId);
      const lower = dto.odometer < visit.left_odometer;
      if (lower && !dto.odometerLowerReason) {
        throw new UnprocessableEntityException({
          code: WORKSHOP_CAR_AWAY_CODES.ODOMETER_LOWER,
          message:
            'The mileage is lower than at departure. Give a reason to record it.',
          previousOdometer: visit.left_odometer,
        });
      }
      await this.claimReturn(tx, scope, orderId, since, {});
      const returnedAt = new Date();
      await tx.workshopOrderVisit.updateMany({
        where: { id: visit.id, tenant_id: scope.tenantId, returned_at: null },
        data: {
          returned_at: returnedAt,
          returned_by_user_id: actorUserId,
          returned_odometer: dto.odometer,
          odometer_lower_reason: lower
            ? (dto.odometerLowerReason ?? null)
            : null,
          new_damage_note: dto.newDamageNote || null,
        },
      });
      await advanceVehicleMileage(
        tx,
        scope.tenantId,
        order.vehicle_id,
        dto.odometer,
      );
      await this.recordAudit(tx, orderId, actorUserId, {
        before: { car_with_customer_since: since.toISOString() },
        after: { car_with_customer_since: null },
      });
    });
    return this.getState(orderId);
  }

  /** Until the next visit starts: the car is back, the old bay is taken again only if it is free. */
  async undo(orderId: string): Promise<CarAwayUndoDto> {
    const scope = await this.scope('Undoing that the customer took the car');
    const actorUserId = await this.actor(scope);
    return this.prisma.$transaction(async (tx) => {
      const order = await this.readPlan(tx, scope, orderId);
      const since = order.car_with_customer_since;
      if (!since) throw notAway();
      const visit = await this.openVisit(tx, scope, orderId);
      const window = {
        scheduled_start_at: visit.planned_start_at,
        scheduled_end_at: visit.planned_end_at,
      };
      const upcoming =
        visit.planned_end_at !== null && visit.planned_end_at > new Date();
      // A past window is checked like an order without one: from now on the car holds the bay.
      await this.claimReturn(tx, scope, orderId, since, {
        mechanic_id: visit.mechanic_id,
        bay_id: null,
        ...(upcoming
          ? window
          : { scheduled_start_at: null, scheduled_end_at: null }),
      });
      const bayId = await this.freeBay(tx, orderId, visit.bay_id);
      await tx.workshopOrder.updateMany({
        where: this.orderWhere(scope, orderId),
        data: { bay_id: bayId, ...window },
      });
      await tx.workshopOrderVisit.deleteMany({
        where: { id: visit.id, tenant_id: scope.tenantId },
      });
      const visitsLeft = await tx.workshopOrderVisit.count({
        where: { tenant_id: scope.tenantId, workshop_order_id: orderId },
      });
      await tx.workshopOrder.updateMany({
        where: this.orderWhere(scope, orderId),
        data: { has_car_visits: visitsLeft > 0 },
      });
      await this.recordMove(tx, scope, orderId, order, {
        bayId,
        startAt: visit.planned_start_at,
        endAt: visit.planned_end_at,
      });
      await this.recordAudit(tx, orderId, actorUserId, {
        before: { car_with_customer_since: since.toISOString() },
        after: { car_with_customer_since: null },
      });
      return { bayRestored: visit.bay_id === null || bayId !== null };
    });
  }

  /** Claim first: a completion running in parallel changes the status and this matches nothing. */
  private async claimDeparture(
    tx: Prisma.TransactionClient,
    scope: EstimateScope,
    order: PlanOrder,
    leftAt: Date,
  ): Promise<void> {
    const claimed = await tx.workshopOrder.updateMany({
      where: {
        ...this.orderWhere(scope, order.id),
        status: WorkshopOrderStatus.IN_PROGRESS,
        car_with_customer_since: null,
        bay_id: order.bay_id,
        mechanic_id: order.mechanic_id,
        scheduled_start_at: order.scheduled_start_at,
        scheduled_end_at: order.scheduled_end_at,
      },
      data: {
        car_with_customer_since: leftAt,
        has_car_visits: true,
        bay_id: null,
        mechanic_id: null,
        scheduled_start_at: null,
        scheduled_end_at: null,
      },
    });
    if (claimed.count > 0) return;
    assertCanLeave(await this.readPlan(tx, scope, order.id));
    throw conflict(
      'WORKSHOP_SCHEDULE_CHANGED',
      'The appointment was changed in the meantime.',
    );
  }

  /** The loan car question is only asked, and only stored, while one is handed out. */
  private async loanerAnswer(
    tx: Prisma.TransactionClient,
    scope: EstimateScope,
    orderId: string,
    dto: TakeCarAwayDto,
  ): Promise<boolean | null> {
    const loanerOut = await tx.loanerBooking.count({
      where: {
        tenant_id: scope.tenantId,
        workshop_order_id: orderId,
        status: LoanerBookingStatus.HANDED_OVER,
      },
    });
    if (loanerOut === 0) return null;
    if (dto.loanerReturns === undefined) {
      throw new UnprocessableEntityException({
        code: WORKSHOP_CAR_AWAY_CODES.LOANER_ANSWER_REQUIRED,
        message: 'Say whether the loaner car comes back.',
      });
    }
    return dto.loanerReturns;
  }

  private async freeBay(
    tx: Prisma.TransactionClient,
    orderId: string,
    bayId: string | null,
  ): Promise<string | null> {
    if (!bayId) return null;
    try {
      await this.scheduleService.assertBayFreeForOrder({ tx, orderId, bayId });
      return bayId;
    } catch (error) {
      // Occupied, held or gone: the car is back, only the bay stays with its new booking.
      if (
        error instanceof ConflictException ||
        error instanceof NotFoundException
      ) {
        return null;
      }
      throw error;
    }
  }

  private async claimReturn(
    tx: Prisma.TransactionClient,
    scope: EstimateScope,
    orderId: string,
    since: Date,
    data: Prisma.WorkshopOrderUncheckedUpdateManyInput,
  ): Promise<void> {
    const claimed = await tx.workshopOrder.updateMany({
      where: {
        ...this.orderWhere(scope, orderId),
        car_with_customer_since: since,
      },
      data: { ...data, car_with_customer_since: null },
    });
    if (claimed.count === 0) throw notAway();
  }

  private async assertNoRunningTime(
    tx: Prisma.TransactionClient,
    scope: EstimateScope,
    orderId: string,
  ): Promise<void> {
    const running = await tx.laborEntry.findMany({
      where: {
        tenant_id: scope.tenantId,
        ended_at: null,
        workshop_task: { workshop_order_id: orderId },
      },
      select: { employee: { select: { name: true } } },
    });
    if (running.length === 0) return;
    const mechanicName = running.map((entry) => entry.employee.name).join(', ');
    throw conflict(
      WORKSHOP_CAR_AWAY_CODES.TIME_RUNNING,
      'Stop the running time entries first.',
      { mechanicName },
    );
  }

  private async assertWorkshopManager(
    scope: EstimateScope,
    actorUserId: string,
  ): Promise<void> {
    const role = this.tenantContext.getAuthenticatedUser()?.role;
    if (role === 'OWNER' || role === 'ADMIN') return;
    const manager = await this.prisma.employee.findFirst({
      where: {
        tenant_id: scope.tenantId,
        user_id: actorUserId,
        is_active: true,
        role: EmployeeRole.WORKSHOP_MANAGER,
      },
      select: { id: true },
    });
    if (!manager) {
      throw new ForbiddenException({
        code: WORKSHOP_CAR_AWAY_CODES.MANAGER_REQUIRED,
        message:
          'Only the workshop manager may release a car that must not be driven.',
      });
    }
  }

  private async openVisit(
    tx: Prisma.TransactionClient,
    scope: EstimateScope,
    orderId: string,
  ): Promise<WorkshopOrderVisit> {
    const visit = await tx.workshopOrderVisit.findFirst({
      where: {
        tenant_id: scope.tenantId,
        workshop_order_id: orderId,
        returned_at: null,
      },
      orderBy: { left_at: 'desc' },
    });
    if (!visit) throw notAway();
    return visit;
  }

  private async readPlan(
    tx: Prisma.TransactionClient,
    scope: EstimateScope,
    orderId: string,
  ): Promise<PlanOrder> {
    const order = await tx.workshopOrder.findFirst({
      where: this.orderWhere(scope, orderId),
      select: PLAN_SELECT,
    });
    if (!order) throw new NotFoundException('Workshop order not found');
    return order;
  }

  private async recordMove(
    tx: Prisma.TransactionClient,
    scope: EstimateScope,
    orderId: string,
    previous: PlanOrder,
    current: { bayId: string | null; startAt: Date | null; endAt: Date | null },
  ): Promise<void> {
    await appendWorkshopOrderRescheduledIfMoved(tx, this.domainEventStore, {
      tenantId: scope.tenantId,
      siteId: scope.siteId,
      orderId,
      previous: {
        bayId: previous.bay_id,
        startAt: previous.scheduled_start_at,
        endAt: previous.scheduled_end_at,
      },
      current,
    });
  }

  private async recordAudit(
    tx: Prisma.TransactionClient,
    orderId: string,
    actorUserId: string,
    change: { before: object; after: object },
  ): Promise<void> {
    await this.audit.recordTenantMutation(
      {
        entityType: 'WorkshopOrder',
        entityId: orderId,
        action: AuditLogAction.UPDATE,
        actorUserId,
        source: WORKSHOP_CAR_AWAY_AUDIT_SOURCE,
        before: change.before,
        after: change.after,
      },
      tx,
    );
  }

  private orderWhere(scope: EstimateScope, orderId: string) {
    return { id: orderId, tenant_id: scope.tenantId, site_id: scope.siteId };
  }

  private scope(action: string): Promise<EstimateScope> {
    assertBackOfficeRole(this.tenantContext, action);
    return resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
  }

  private actor(scope: EstimateScope): Promise<string> {
    return resolveActorUserId({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      tenantId: scope.tenantId,
    });
  }
}

/** The visit that ends now: what was planned, and what was recorded at the departure. */
function departureData(order: PlanOrder, dto: TakeCarAwayDto, leftAt: Date) {
  return {
    workshop_order_id: order.id,
    planned_start_at: order.scheduled_start_at,
    planned_end_at: order.scheduled_end_at,
    bay_id: order.bay_id,
    bay_name: order.bay?.name ?? null,
    mechanic_id: order.mechanic_id,
    mechanic_name: order.mechanic?.name ?? null,
    left_at: leftAt,
    left_odometer: dto.odometer,
    reason: dto.reason,
    reason_note: dto.reasonNote ?? null,
    taken_by: dto.takenBy,
    drivable: dto.drivable,
    safety_note: dto.safetyNote || null,
    manager_reason: dto.drivable ? null : (dto.managerReason ?? null),
  };
}

function assertCanLeave(order: PlanOrder): void {
  if (order.car_with_customer_since) {
    throw conflict(
      WORKSHOP_CAR_AWAY_CODES.ALREADY_AWAY,
      'The customer already has the car.',
    );
  }
  if (order.status !== WorkshopOrderStatus.IN_PROGRESS) {
    throw conflict(
      WORKSHOP_CAR_AWAY_CODES.NOT_IN_PROGRESS,
      'Only an order in work can be left with the customer.',
    );
  }
}
