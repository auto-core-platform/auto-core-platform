import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { LeaveDayPart, LeaveRequestStatus, type Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { PLANNABLE_WHERE } from '../employee/employee-plannable.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ReassignBoardDto } from './dto/reassign-board.dto.js';
import {
  currentScheduleSelect,
  resolveSiteToday,
  targetHoursForDay,
  worksAtSite,
} from './workshop-board-assign.helpers.js';
import { WORKSHOP_BOARD_ERROR_CODES } from './workshop-board-handover.helpers.js';
import {
  BoardPresenceStatus,
  canReadBoardAttendance,
  loadBoardPresence,
  type BoardPresence,
} from './workshop-board-presence.helpers.js';
import {
  appointmentInLeave,
  isHalfDay,
  leavePartOn,
} from './workshop-board-reassign.leave.js';
import {
  proposeReassignment,
  type ProposalCandidate,
} from './workshop-board-reassign.proposal.js';
import { applyReassignMoves } from './workshop-board-reassign.write.js';
import {
  BOARD_TIME_ZONE,
  boardActiveScope,
  endOfBoardDayUtc,
} from './workshop-board-scope.js';
import { loadBoardWeek } from './workshop-board-week.js';
import { plannedLaborHoursOnDay } from './workshop-capacity.helpers.js';
import { applyShare, loadProductiveShares } from './workshop-capacity.share.js';
import { formatLocalDate, isValidIsoDate } from './workshop-planner.time.js';
import { WorkshopSettingsService } from './workshop-settings.service.js';

const ABSENT_STATUSES: BoardPresenceStatus[] = [
  BoardPresenceStatus.ON_LEAVE,
  BoardPresenceStatus.NOT_PRESENT,
  BoardPresenceStatus.AT_DOCTOR,
];

const ORDER_SELECT = {
  id: true,
  order_number: true,
  status: true,
  mechanic_id: true,
  bay_id: true,
  scheduled_start_at: true,
  scheduled_end_at: true,
  vehicle: { select: { plate: true } },
  tasks: {
    select: {
      id: true,
      status: true,
      mechanic_id: true,
      line_items: true,
    },
  },
} satisfies Prisma.WorkshopOrderSelect;

type ReassignOrder = Prisma.WorkshopOrderGetPayload<{
  select: typeof ORDER_SELECT;
}>;

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** Without clock data a half-day absence does not tell which half the colleague is away now. */
function isPresent(
  presence: BoardPresence | undefined,
  readsAttendance: boolean,
): boolean {
  if (!presence) return false;
  if (!readsAttendance && isHalfDay(presence.leaveDayPart)) return true;
  return !ABSENT_STATUSES.includes(presence.presenceStatus);
}

/** Bulk handover of an absent mechanic's orders (AUT-3753). */
@Injectable()
export class WorkshopBoardReassignService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(WorkshopSettingsService)
    private readonly settingsService: WorkshopSettingsService,
  ) {}

  private async scope() {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    return { tenantId, siteId };
  }

  private bookedLeave(tenantId: string, ids: string[], from: Date, to?: Date) {
    return this.prisma.leaveRequest.findMany({
      where: {
        tenant_id: tenantId,
        employee_id: { in: ids },
        status: LeaveRequestStatus.BOOKED,
        start_on: { lte: to ?? from },
        end_on: { gte: from },
      },
      select: {
        employee_id: true,
        start_on: true,
        end_on: true,
        day_part: true,
      },
    });
  }

  async preview(mechanicId: string, date?: string) {
    if (date !== undefined && !isValidIsoDate(date)) {
      throw new BadRequestException('date must be a valid YYYY-MM-DD date');
    }
    const { tenantId, siteId } = await this.scope();
    const siteToday = await resolveSiteToday(this.prisma, tenantId, siteId);
    const day = date ?? isoDay(siteToday);
    const boardDay = new Date(`${day}T00:00:00.000Z`);

    const mechanic = await this.prisma.employee.findFirst({
      where: { id: mechanicId, tenant_id: tenantId },
      select: { name: true },
    });
    if (!mechanic) {
      throw new NotFoundException({
        code: WORKSHOP_BOARD_ERROR_CODES.MECHANIC_NOT_FOUND,
        message: `Employee ${mechanicId} not found`,
      });
    }
    const absence = await this.bookedLeave(tenantId, [mechanicId], boardDay);
    // On a half day the mechanic is there for the rest of it: nothing to hand over in bulk.
    if (leavePartOn(absence, mechanicId, day) !== LeaveDayPart.FULL) {
      throw new UnprocessableEntityException({
        code: WORKSHOP_BOARD_ERROR_CODES.MECHANIC_NOT_ABSENT,
        message: 'The mechanic has no full-day absence on this day.',
      });
    }
    const leaveUntil = absence.map((leave) => isoDay(leave.end_on)).sort();
    const lastDay = leaveUntil[leaveUntil.length - 1];

    // Everything open up to the end of the absence: the source of the list and of the colleagues' load.
    const openOrders = await this.prisma.workshopOrder.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        ...boardActiveScope(endOfBoardDayUtc(lastDay)),
      },
      select: ORDER_SELECT,
      orderBy: { createdAt: 'asc' },
    });
    const hoursOf = await this.plannedHoursReader(tenantId, siteId);
    const own = openOrders.filter((order) => order.mechanic_id === mechanicId);
    const orderDay = (order: ReassignOrder) => {
      const start = order.scheduled_start_at;
      const startDay = start ? formatLocalDate(start, BOARD_TIME_ZONE) : day;
      return startDay > day ? startDay : day;
    };
    const listed = own.map((order) => ({
      order,
      orderId: order.id,
      day: orderDay(order),
      appointment: order,
      // Only tasks without an own mechanic follow the order.
      hours: hoursOf(order, orderDay(order))
        .filter((share) => share.mechanicId === null)
        .reduce((sum, share) => sum + share.hours, 0),
    }));

    const candidates = await this.candidates({
      tenantId,
      siteId,
      mechanicId,
      siteToday,
      boardDay,
      lastDay: new Date(`${lastDay}T00:00:00.000Z`),
      openOrders,
      hoursOf,
    });
    const proposal = proposeReassignment(
      listed,
      candidates.filter((candidate) => candidate.present),
    );
    const running = await this.ordersWithRunningTime(tenantId, own);

    return {
      mechanicName: mechanic.name,
      leaveUntil: lastDay,
      orders: listed.map((row) => ({
        orderId: row.orderId,
        orderNumber: row.order.order_number,
        plate: row.order.vehicle.plate,
        scheduledStartAt: row.order.scheduled_start_at,
        hours: Math.round(row.hours * 100) / 100,
        runningTime: running.has(row.orderId),
        suggestedMechanicId: proposal.get(row.orderId) ?? null,
      })),
      candidates: candidates.map((candidate) => ({
        id: candidate.id,
        name: candidate.name,
        present: candidate.present,
        freeHours: candidate.freeHoursOn(day) ?? null,
      })),
    };
  }

  private async plannedHoursReader(tenantId: string, siteId: string) {
    const week = await loadBoardWeek(
      this.prisma,
      this.settingsService,
      tenantId,
      siteId,
    );
    return (order: ReassignOrder, day: string) =>
      plannedLaborHoursOnDay(order, week, day).byMechanic;
  }

  /** Orders whose tasks without an own mechanic have open labor time (they follow the order). */
  private async ordersWithRunningTime(
    tenantId: string,
    orders: ReassignOrder[],
  ): Promise<Set<string>> {
    const orderByTask = new Map(
      orders.flatMap((order) =>
        order.tasks
          .filter((task) => task.mechanic_id === null)
          .map((task) => [task.id, order.id] as const),
      ),
    );
    if (orderByTask.size === 0) return new Set();
    const entries = await this.prisma.laborEntry.findMany({
      where: {
        tenant_id: tenantId,
        workshop_task_id: { in: [...orderByTask.keys()] },
        ended_at: null,
      },
      select: { workshop_task_id: true },
    });
    return new Set(
      entries.map((entry) => orderByTask.get(entry.workshop_task_id) as string),
    );
  }

  /** Colleagues of the site with their presence and free hours per day. */
  private async candidates(input: {
    tenantId: string;
    siteId: string;
    mechanicId: string;
    siteToday: Date;
    boardDay: Date;
    lastDay: Date;
    openOrders: ReassignOrder[];
    hoursOf: (
      order: ReassignOrder,
      day: string,
    ) => { mechanicId: string | null; hours: number }[];
  }) {
    const { tenantId, siteId, siteToday, boardDay, openOrders, hoursOf } =
      input;
    const employees = await this.prisma.employee.findMany({
      where: {
        tenant_id: tenantId,
        is_active: true,
        id: { not: input.mechanicId },
        ...PLANNABLE_WHERE,
      },
      orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        name: true,
        role: true,
        workSchedules: currentScheduleSelect(siteToday),
      },
    });
    const atSite = employees.filter((employee) =>
      worksAtSite(employee.workSchedules, siteId),
    );
    const ids = atSite.map((employee) => employee.id);
    // Same gate as the board header: clock events are HR data and describe the present only.
    const readsAttendance =
      canReadBoardAttendance(this.tenantContext.getAuthenticatedUser()?.role) &&
      boardDay.getTime() === siteToday.getTime();
    const [presence, leaves, shareOf] = await Promise.all([
      loadBoardPresence(this.prisma, tenantId, ids, boardDay, readsAttendance),
      this.bookedLeave(tenantId, ids, boardDay, input.lastDay),
      loadProductiveShares(this.prisma, tenantId),
    ]);

    return atSite.map((employee) => {
      const freeHoursOn: ProposalCandidate['freeHoursOn'] = (
        day,
        appointment,
      ) => {
        const leavePart = leavePartOn(leaves, employee.id, day);
        const target = applyShare(
          targetHoursForDay(
            employee.workSchedules,
            new Date(`${day}T00:00:00.000Z`),
          ),
          shareOf(employee, day),
        );
        // Away (all day, or at the appointment) or not working that day: cannot take the order.
        const away =
          leavePart === LeaveDayPart.FULL ||
          (appointment && appointmentInLeave(leavePart, appointment, day));
        if (away || target === 0) return undefined;
        if (target === null) return null;
        const load = openOrders
          .flatMap((order) =>
            hoursOf(order, day).filter(
              (share) =>
                (share.mechanicId ?? order.mechanic_id) === employee.id,
            ),
          )
          .reduce((sum, share) => sum + share.hours, 0);
        // A half day offers half the hours, as in the capacity view.
        const offered = isHalfDay(leavePart) ? target / 2 : target;
        return Math.round((offered - load) * 100) / 100;
      };
      return {
        id: employee.id,
        name: employee.name,
        present: isPresent(presence.get(employee.id), readsAttendance),
        freeHoursOn,
      };
    });
  }

  async reassign(dto: ReassignBoardDto) {
    const scope = await this.scope();
    await this.prisma.$transaction(
      (tx) => applyReassignMoves(tx, scope, dto.moves),
      { timeout: 30_000 },
    );
    return { moved: dto.moves.length };
  }
}
