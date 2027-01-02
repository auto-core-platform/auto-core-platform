import { PLANNABLE_WHERE } from '../employee/employee-plannable.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  WorkshopOrderStatus,
  WorkshopTaskStatus,
  type Prisma,
} from '@prisma/client';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { legacyAccessOfRole } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateWorkshopOrderDto } from './dto/create-workshop-order.dto.js';
import {
  formatLocalDate,
  zonedWallClockToUtc,
  parseHhMm,
  parseLocalDate,
} from './workshop-planner.time.js';
import {
  findOccupyingHolds,
  WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST_CODE,
  WORKSHOP_BAY_HELD_NO_DETAILS_CODE,
  WORKSHOP_BAY_OCCUPIED_CODE,
} from './workshop-booking-holds.js';
import {
  holdBayFromForCarsOnFloor,
  nextBookedStart,
  unscheduledBayRange,
} from './workshop-board-bay-range.js';
import { plannedLaborHoursOf } from './workshop-capacity.helpers.js';
import { floorOccupancy } from './workshop-floor-occupancy.js';
import { WorkshopPlannerService } from './workshop-planner.service.js';
import {
  assertScheduleWindowPlausible,
  parseScheduleInstant,
} from './workshop-schedule-instant.js';
import {
  currentScheduleSelect,
  resolveSiteToday,
  worksAtSite,
} from './workshop-board-assign.helpers.js';
import { WORKSHOP_BOARD_ERROR_CODES } from './workshop-board-handover.helpers.js';
import { WorkshopSettingsService } from './workshop-settings.service.js';

type OccupyingOrder = {
  order_number: string;
  status: WorkshopOrderStatus;
  scheduled_start_at: Date | null;
  scheduled_end_at: Date | null;
  car_with_customer_since?: Date | null;
};

/** First active order whose occupancy overlaps [start, end); overdue and running orders hold the bay until closing (AUT-2409). */
function findBlockingWindow(
  occupying: OccupyingOrder[],
  todayWindow: { start: Date; end: Date },
  range: { start: Date; end: Date },
  now: Date,
): { orderNumber: string; start: Date; end: Date } | null {
  for (const order of occupying) {
    const window = floorOccupancy(order, todayWindow, now)?.window;
    if (window && window.start < range.end && window.end > range.start) {
      return { orderNumber: order.order_number, ...window };
    }
  }
  return null;
}

export const WORKSHOP_SCHEDULE_DAY_CLOSED_CODE = 'WORKSHOP_SCHEDULE_DAY_CLOSED';
export const WORKSHOP_SCHEDULE_FIELDS_REQUIRED_CODE =
  'WORKSHOP_SCHEDULE_FIELDS_REQUIRED';
export const WORKSHOP_SCHEDULE_IN_PROGRESS_LOCKED_CODE =
  'WORKSHOP_SCHEDULE_IN_PROGRESS_LOCKED';

function inProgressLocked(message: string): BadRequestException {
  return new BadRequestException({
    code: WORKSHOP_SCHEDULE_IN_PROGRESS_LOCKED_CODE,
    message,
  });
}

export type BookedWindow = {
  bayId: string;
  mechanicId: string | null;
  start: Date;
  end: Date;
};

/** Tolerance for "now" so a slot starting right now stays bookable (AUT-2062). */
const PAST_START_TOLERANCE_MS = 15 * 60 * 1000;

const ACTIVE_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.SCHEDULED,
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
];

type InProgressExisting = {
  bay_id: string | null;
  mechanic_id: string | null;
  scheduled_start_at: Date | null;
  scheduled_end_at: Date | null;
};

type InProgressChange = {
  bayId?: string;
  mechanicId?: string | null;
  scheduledStartAt?: string;
  scheduledEndAt?: string;
};

/** A first bay for a running order without one keeps the window (AUT-2521). */
function setsFirstBay(
  existing: InProgressExisting,
  dto: InProgressChange,
): boolean {
  return existing.bay_id === null && dto.bayId !== undefined;
}

function isSlotless(existing: InProgressExisting): boolean {
  return (
    existing.scheduled_start_at === null && existing.scheduled_end_at === null
  );
}

function changesLockedFields(
  existing: InProgressExisting,
  dto: InProgressChange,
): boolean {
  const otherBay =
    dto.bayId !== undefined &&
    dto.bayId !== existing.bay_id &&
    !setsFirstBay(existing, dto);
  const otherMechanic =
    dto.mechanicId !== undefined && dto.mechanicId !== existing.mechanic_id;
  // A running order without any slot may get its window together with the bay.
  const otherStart =
    !isSlotless(existing) &&
    dto.scheduledStartAt !== undefined &&
    parseScheduleInstant(dto.scheduledStartAt).getTime() !==
      existing.scheduled_start_at?.getTime();
  return otherBay || otherMechanic || otherStart;
}

function isLaterEnd(existingEnd: Date | null, newEnd: Date | null): boolean {
  return (
    newEnd !== null &&
    existingEnd !== null &&
    !Number.isNaN(newEnd.getTime()) &&
    newEnd > existingEnd
  );
}

/** A running order keeps its bay, mechanic and start; only a later end is allowed. Without a bay it may get one. */
function assertInProgressExtensionOnly(
  existing: InProgressExisting,
  dto: InProgressChange,
): void {
  if (changesLockedFields(existing, dto)) {
    throw inProgressLocked(
      'Only the end of an IN_PROGRESS order can be changed',
    );
  }
  const newEnd = dto.scheduledEndAt
    ? parseScheduleInstant(dto.scheduledEndAt)
    : null;
  const existingEnd = existing.scheduled_end_at;
  const endUnchanged =
    existingEnd !== null &&
    (newEnd === null || newEnd.getTime() === existingEnd.getTime());
  if (setsFirstBay(existing, dto) && (endUnchanged || isSlotless(existing))) {
    return;
  }
  if (!isLaterEnd(existingEnd, newEnd)) {
    throw inProgressLocked(
      'An IN_PROGRESS order can only be extended to a later end',
    );
  }
}

/** Keeps an unparsable request string as-is so assertCanBook answers 400 instead of toISOString throwing. */
function isoOrRaw(raw: string | undefined, parsed: Date): string {
  return raw ?? parsed.toISOString();
}

function assertStartNotInPast(start: Date, allowed?: boolean): void {
  if (!allowed && start.getTime() < Date.now() - PAST_START_TOLERANCE_MS) {
    throw new UnprocessableEntityException({
      code: 'SCHEDULE_START_IN_PAST',
      message:
        'The scheduled start lies in the past. Pick a time from now on, or confirm a retroactive entry.',
    });
  }
}

function isSameInstant(a: Date | null, b: Date): boolean {
  return a !== null && a.getTime() === b.getTime();
}

type RescheduleExisting = {
  vehicle_id: string;
  bay_id: string | null;
  mechanic_id: string | null;
  scheduled_start_at: Date | null;
  scheduled_end_at: Date | null;
  status: WorkshopOrderStatus;
  car_with_customer_since?: Date | null;
};

type RescheduleChange = {
  bayId?: string;
  mechanicId?: string | null;
  scheduledStartAt?: string;
  scheduledEndAt?: string;
};

/** Validates a SCHEDULED booking request and returns its window (no past starts unless allowed). */
function parseBookingWindow(dto: CreateWorkshopOrderDto) {
  if (dto.status !== WorkshopOrderStatus.SCHEDULED) {
    throw new BadRequestException('assertCanBook is for SCHEDULED orders');
  }
  if (!dto.bayId || !dto.scheduledStartAt || !dto.scheduledEndAt) {
    throw new BadRequestException(
      'SCHEDULED orders require bayId, scheduledStartAt, and scheduledEndAt',
    );
  }
  return {
    bayId: dto.bayId,
    ...parseAppointmentSlot(
      dto.scheduledStartAt,
      dto.scheduledEndAt,
      dto.allowPastStart,
    ),
  };
}

/** Start and end of an appointment: parsable, ordered, plausible and (unless allowed) not in the past. */
export function parseAppointmentSlot(
  startRaw: string,
  endRaw: string,
  allowPastStart?: boolean,
): { start: Date; end: Date } {
  const start = parseScheduleInstant(startRaw);
  const end = parseScheduleInstant(endRaw);
  // An unparsable value is reported on its own field; only a real end <= start is an order error (AUT-2477).
  for (const [field, value] of [
    ['scheduledStartAt', start],
    ['scheduledEndAt', end],
  ] as const) {
    if (Number.isNaN(value.getTime())) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        field_issues: [{ field, code: 'invalid_date' }],
      });
    }
  }
  if (end <= start) {
    throw new BadRequestException({
      code: 'WORKSHOP_SCHEDULE_END_BEFORE_START',
      message: 'WORKSHOP_SCHEDULE_END_BEFORE_START',
    });
  }

  assertScheduleWindowPlausible(start, end);
  assertStartNotInPast(start, allowPastStart);
  return { start, end };
}

function assertScheduleChangeAllowed(
  existing: Parameters<typeof assertInProgressExtensionOnly>[0] & {
    status: WorkshopOrderStatus;
    car_with_customer_since?: Date | null;
  },
  dto: Parameters<typeof assertInProgressExtensionOnly>[1],
): void {
  // AUT-4621: with the car away, the next visit is planned freely like a new appointment.
  if (existing.car_with_customer_since) return;
  if (existing.status === WorkshopOrderStatus.IN_PROGRESS) {
    assertInProgressExtensionOnly(existing, dto);
  } else if (
    existing.status !== WorkshopOrderStatus.SCHEDULED &&
    existing.status !== WorkshopOrderStatus.INTAKE
  ) {
    throw new BadRequestException(
      'Schedule changes are allowed only for SCHEDULED, INTAKE or IN_PROGRESS orders',
    );
  }
}

/** Merges the patch over the stored schedule and validates that a full window results. */
function resolveRescheduleTarget(
  existing: RescheduleExisting,
  dto: RescheduleChange,
) {
  assertScheduleChangeAllowed(existing, dto);

  const bayId = dto.bayId ?? existing.bay_id;
  const start = dto.scheduledStartAt
    ? parseScheduleInstant(dto.scheduledStartAt)
    : existing.scheduled_start_at;
  const end = dto.scheduledEndAt
    ? parseScheduleInstant(dto.scheduledEndAt)
    : existing.scheduled_end_at;

  if (!bayId || !start || !end) {
    throw new BadRequestException({
      code: WORKSHOP_SCHEDULE_FIELDS_REQUIRED_CODE,
      message: WORKSHOP_SCHEDULE_FIELDS_REQUIRED_CODE,
    });
  }

  const mechanicId =
    dto.mechanicId !== undefined ? dto.mechanicId : existing.mechanic_id;

  return { bayId, start, end, mechanicId };
}

@Injectable()
export class WorkshopScheduleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly settingsService: WorkshopSettingsService,
    private readonly plannerService: WorkshopPlannerService,
  ) {}

  async assertCanBook(
    dto: CreateWorkshopOrderDto,
    excludeOrderId?: string,
    tx?: Prisma.TransactionClient,
    keptMechanicId?: string | null,
  ): Promise<BookedWindow> {
    const { bayId, start, end } = parseBookingWindow(dto);

    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const db = tx ?? this.prisma;
    const locked = await db.bay.updateMany({
      where: {
        id: bayId,
        tenant_id: tenantId,
        site_id: siteId,
        is_active: true,
      },
      data: { updatedAt: new Date() },
    });
    if (locked.count === 0) {
      throw new NotFoundException(`Bay ${bayId} not found`);
    }

    const mechanicId: string | null = dto.mechanicId ?? null;
    if (mechanicId) {
      await this.assertMechanicBookable(db, {
        tenantId,
        siteId,
        mechanicId,
        isKept: mechanicId === keptMechanicId,
      });
    }

    await this.assertBayFree({
      db,
      tenantId,
      siteId,
      bayId,
      start,
      end,
      excludeOrderId,
    });

    return { bayId, mechanicId, start, end };
  }

  /** A mechanic of the site; one the order already has stays bookable after a move to another site (AUT-4924). */
  private async assertMechanicBookable(
    db: Prisma.TransactionClient | PrismaService,
    input: {
      tenantId: string;
      siteId: string;
      mechanicId: string;
      isKept: boolean;
    },
  ): Promise<void> {
    const { tenantId, siteId, mechanicId, isKept } = input;
    const today = await resolveSiteToday(db, tenantId, siteId);
    const mechanic = await db.employee.findFirst({
      where: {
        id: mechanicId,
        tenant_id: tenantId,
        is_active: true,
        ...PLANNABLE_WHERE,
      },
      select: { id: true, workSchedules: currentScheduleSelect(today) },
    });
    if (!mechanic) {
      throw new BadRequestException(
        'Mechanic must be an active plannable employee',
      );
    }
    if (!isKept && !worksAtSite(mechanic.workSchedules, siteId)) {
      throw new UnprocessableEntityException({
        code: WORKSHOP_BOARD_ERROR_CODES.MECHANIC_NOT_AT_SITE,
        message: `Employee ${mechanicId} does not work at this site`,
      });
    }
  }

  /**
   * Board assignment (AUT-2511): same conflict check as a reschedule, for the order's own window. Without one it
   * checks from now for the open planned labor time and reports the bay's next booking today (AUT-3749).
   * Locks the bay row, ignores the order itself, holds included. Runs in the caller's transaction.
   */
  async assertBayFreeForOrder(input: {
    tx: Prisma.TransactionClient;
    orderId: string;
    bayId: string;
  }): Promise<{ nextBookedAt: Date | null }> {
    const { tx, orderId, bayId } = input;
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const locked = await tx.bay.updateMany({
      where: {
        id: bayId,
        tenant_id: tenantId,
        site_id: siteId,
        is_active: true,
      },
      data: { updatedAt: new Date() },
    });
    if (locked.count === 0) {
      throw new NotFoundException(`Bay ${bayId} not found`);
    }
    const check = { db: tx, tenantId, siteId, bayId, excludeOrderId: orderId };
    const order = await tx.workshopOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      select: {
        scheduled_start_at: true,
        scheduled_end_at: true,
        tasks: {
          where: {
            tenant_id: tenantId,
            status: { not: WorkshopTaskStatus.DONE },
          },
          select: {
            line_items: {
              where: { tenant_id: tenantId, type: 'LABOR' },
              select: {
                type: true,
                quantity: true,
                is_fixed_price: true,
                standard_aw: true,
              },
            },
          },
        },
      },
    });
    if (order?.scheduled_start_at && order.scheduled_end_at) {
      await this.assertBayFree({
        ...check,
        start: order.scheduled_start_at,
        end: order.scheduled_end_at,
      });
      return { nextBookedAt: null };
    }
    const settings = await this.settingsService.getSettingsForSite(
      tenantId,
      siteId,
    );
    const holidays = await tx.workshopHoliday.findMany({
      where: { tenant_id: tenantId, site_id: siteId },
    });
    const now = new Date();
    const range = unscheduledBayRange(
      now,
      this.todayOpeningWindow(settings, holidays),
      plannedLaborHoursOf(order?.tasks ?? []),
    );
    const { occupying, todayWindow } = await this.assertBayFree({
      ...check,
      ...range,
      carsOnFloorHoldNow: true,
    });
    const holds = await findOccupyingHolds(tx, {
      tenantId,
      siteId,
      now,
      bayId,
      overlapping: { from: range.end, to: todayWindow.end },
    });
    const windows = occupying.flatMap(
      (row) => floorOccupancy(row, todayWindow, now)?.window ?? [],
    );
    return {
      nextBookedAt: nextBookedStart(
        [...windows, ...holds],
        range.end,
        todayWindow.end,
      ),
    };
  }

  /**
   * Public booking path (ADR-0041 §5): locks the bay row and checks it is free, holds included, for an explicit
   * tenant and site. Runs inside the caller's transaction, after the site row lock.
   */
  async assertBayHoldable(
    input: {
      tenantId: string;
      siteId: string;
      bayId: string;
      start: Date;
      end: Date;
      excludeRequestId?: string;
    },
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const locked = await tx.bay.updateMany({
      where: {
        id: input.bayId,
        tenant_id: input.tenantId,
        site_id: input.siteId,
        is_active: true,
      },
      data: { updatedAt: new Date() },
    });
    if (locked.count === 0) {
      throw new NotFoundException(`Bay ${input.bayId} not found`);
    }
    await this.assertBayFree({ db: tx, ...input });
  }

  private callerMayReadOnlineRequests(): boolean {
    const role = this.tenantContext.getAuthenticatedUser()?.role;
    return (
      legacyAccessOfRole(role).permissions.has('online_booking.request.read') ||
      // AUT-4919: a custom role has no role name.
      TenantContextStorage.getCustomRolePermissions().has(
        'online_booking.request.read',
      )
    );
  }

  /** A verified hold on the bay blocks staff and public bookings alike (ADR-0041 §6.1). */
  private async assertNoHoldOverlap(input: {
    db: Prisma.TransactionClient | PrismaService;
    tenantId: string;
    siteId: string;
    bayId: string;
    start: Date;
    end: Date;
    excludeRequestId?: string;
  }): Promise<void> {
    const holds = await findOccupyingHolds(input.db, {
      tenantId: input.tenantId,
      siteId: input.siteId,
      now: new Date(),
      bayId: input.bayId,
      overlapping: { from: input.start, to: input.end },
      excludeRequestId: input.excludeRequestId,
    });
    const [hold] = holds;
    if (hold) {
      const window = {
        message: 'Bay is already held by an online booking request',
        startAt: hold.start.toISOString(),
        endAt: hold.end.toISOString(),
      };
      // The requester's name and id follow online_booking.request.read, like the request list itself.
      throw new ConflictException(
        this.callerMayReadOnlineRequests()
          ? {
              ...window,
              code: WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST_CODE,
              bookingRequestId: hold.id,
              customerName: hold.customerName,
            }
          : { ...window, code: WORKSHOP_BAY_HELD_NO_DETAILS_CODE },
      );
    }
  }

  private async assertBayFree(input: {
    db: Prisma.TransactionClient | PrismaService;
    tenantId: string;
    siteId: string;
    bayId: string;
    start: Date;
    end: Date;
    excludeOrderId?: string;
    excludeRequestId?: string;
    /** Cars on the floor block from `start` on, whatever their planned start (AUT-3749). */
    carsOnFloorHoldNow?: boolean;
  }): Promise<{
    occupying: OccupyingOrder[];
    todayWindow: { start: Date; end: Date };
  }> {
    const occupying = await input.db.workshopOrder.findMany({
      where: {
        tenant_id: input.tenantId,
        site_id: input.siteId,
        bay_id: input.bayId,
        status: { in: ACTIVE_STATUSES },
        ...(input.excludeOrderId ? { id: { not: input.excludeOrderId } } : {}),
      },
      select: {
        id: true,
        order_number: true,
        status: true,
        scheduled_start_at: true,
        scheduled_end_at: true,
        car_with_customer_since: true,
      },
    });

    await this.assertNoHoldOverlap(input);

    const settings = await this.settingsService.getSettingsForSite(
      input.tenantId,
      input.siteId,
    );
    const holidays = await input.db.workshopHoliday.findMany({
      where: { tenant_id: input.tenantId, site_id: input.siteId },
    });
    const todayWindow = this.todayOpeningWindow(settings, holidays);
    const blocking = findBlockingWindow(
      input.carsOnFloorHoldNow
        ? holdBayFromForCarsOnFloor(occupying, input.start, todayWindow.end)
        : occupying,
      todayWindow,
      input,
      new Date(),
    );
    if (blocking) {
      throw new ConflictException({
        message: `Bay is already occupied by ${blocking.orderNumber}`,
        code: WORKSHOP_BAY_OCCUPIED_CODE,
        orderNumber: blocking.orderNumber,
        startAt: blocking.start.toISOString(),
        endAt: blocking.end.toISOString(),
      });
    }
    return { occupying, todayWindow };
  }

  /** Opening hours of today at the site, or the whole local day when closed (for orders without a window). */
  private todayOpeningWindow(
    settings: { timezone: string; openingHours: unknown },
    holidays: Parameters<WorkshopPlannerService['effectiveHours']>[1],
  ): { start: Date; end: Date } {
    const todayLocal = formatLocalDate(new Date(), settings.timezone);
    const todayHours = this.plannerService.effectiveHours(
      todayLocal,
      holidays,
      settings.openingHours as Parameters<
        WorkshopPlannerService['effectiveHours']
      >[2],
    );
    const { year, month, day } = parseLocalDate(todayLocal);
    return todayHours.isClosed || !todayHours.openTime || !todayHours.closeTime
      ? {
          start: zonedWallClockToUtc(settings.timezone, year, month, day, 0, 0),
          end: zonedWallClockToUtc(
            settings.timezone,
            year,
            month,
            day + 1,
            0,
            0,
          ),
        }
      : {
          start: zonedWallClockToUtc(
            settings.timezone,
            year,
            month,
            day,
            parseHhMm(todayHours.openTime).hour,
            parseHhMm(todayHours.openTime).minute,
          ),
          end: zonedWallClockToUtc(
            settings.timezone,
            year,
            month,
            day,
            parseHhMm(todayHours.closeTime).hour,
            parseHhMm(todayHours.closeTime).minute,
          ),
        };
  }

  async rescheduleOrder(
    orderId: string,
    existing: {
      vehicle_id: string;
      bay_id: string | null;
      mechanic_id: string | null;
      scheduled_start_at: Date | null;
      scheduled_end_at: Date | null;
      status: WorkshopOrderStatus;
      car_with_customer_since?: Date | null;
    },
    dto: {
      bayId?: string;
      mechanicId?: string | null;
      scheduledStartAt?: string;
      scheduledEndAt?: string;
      allowPastStart?: boolean;
    },
    tx?: Prisma.TransactionClient,
  ): Promise<BookedWindow> {
    const { bayId, start, end, mechanicId } = resolveRescheduleTarget(
      existing,
      dto,
    );

    // After assertCanBook: it validates start/end first, so invalid dates stay a 400.
    const booked = await this.assertCanBook(
      {
        status: WorkshopOrderStatus.SCHEDULED,
        vehicleId: existing.vehicle_id,
        bayId,
        mechanicId,
        scheduledStartAt: isoOrRaw(dto.scheduledStartAt, start),
        scheduledEndAt: isoOrRaw(dto.scheduledEndAt, end),
        // An unchanged start (e.g. only the bay moves on a running intake) is not a new past booking.
        allowPastStart:
          dto.allowPastStart ||
          isSameInstant(existing.scheduled_start_at, start),
      },
      orderId,
      tx,
      existing.mechanic_id,
    );
    await this.assertDayOpenIfMoved(existing, { start, end }, tx);
    return booked;
  }

  /** Rejects a moved window whose local start day is closed (weekday or holiday) at the active site. */
  private async assertDayOpenIfMoved(
    existing: {
      scheduled_start_at: Date | null;
      scheduled_end_at: Date | null;
    },
    window: { start: Date; end: Date },
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const { start, end } = window;
    if (
      start.getTime() === existing.scheduled_start_at?.getTime() &&
      end.getTime() === existing.scheduled_end_at?.getTime()
    ) {
      return;
    }
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const db = tx ?? this.prisma;
    const settings = await this.settingsService.getSettingsForSite(
      tenantId,
      siteId,
    );
    const holidays = await db.workshopHoliday.findMany({
      where: { tenant_id: tenantId, site_id: siteId },
    });
    const date = formatLocalDate(start, settings.timezone);
    const hours = this.plannerService.effectiveHours(
      date,
      holidays,
      settings.openingHours,
    );
    if (hours.isClosed) {
      throw new UnprocessableEntityException({
        code: WORKSHOP_SCHEDULE_DAY_CLOSED_CODE,
        message: `${WORKSHOP_SCHEDULE_DAY_CLOSED_CODE}: The workshop is closed on ${date}.`,
        date,
      });
    }
  }
}
