import {
  Prisma,
  WorkshopOrderStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import { addWorkingDays } from '../common/calendar/working-days.js';
import { siteDay } from '../common/i18n/vienna-date-time.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  addIsoDays,
  formatLocalDate,
} from '../workshop/workshop-planner.time.js';
import type {
  MechanicDoneTaskDto,
  MechanicPlannedOrderDto,
} from './dto/mechanic-queue-item.dto.js';
import { sumLaborMinutes } from './mechanic-queue.mapper.js';
import { mechanicSiteWhere } from './mechanic-task-access.js';

const PLANNED_ORDER_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.SCHEDULED,
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
];

const VEHICLE_SELECT = {
  select: { id: true, make: true, model: true, year: true, plate: true },
} as const;

const PLANNED_ORDER_SELECT = {
  id: true,
  order_number: true,
  status: true,
  site_id: true,
  mechanic_id: true,
  scheduled_start_at: true,
  site: { select: { timezone: true } },
  vehicle: VEHICLE_SELECT,
  bay: { select: { id: true, name: true } },
  tasks: {
    select: {
      id: true,
      title: true,
      status: true,
      mechanic_id: true,
      bay: { select: { id: true, name: true } },
    },
    orderBy: { sequence: 'asc' },
  },
} satisfies Prisma.WorkshopOrderSelect;

export interface MechanicDayOverviewScope {
  tenantId: string;
  mechanicId: string;
  memberSiteIds: string[];
  /** Tasks already in the active queue; they are not listed as planned again. */
  queueTaskIds: ReadonlySet<string>;
  now?: Date;
}

/** ADR-0014 §2.2: the task's own mechanic wins, else the order's. */
function assignedTaskWhere(mechanicId: string) {
  return {
    OR: [
      { mechanic_id: mechanicId },
      { mechanic_id: null, workshop_order: { mechanic_id: mechanicId } },
    ],
  };
}

/** The next working day of each site, from its opening hours and holidays. */
async function nextWorkingDayBySite(
  prisma: PrismaService,
  tenantId: string,
  siteIds: string[],
  today: string,
): Promise<Map<string, string>> {
  const where = { tenant_id: tenantId, site_id: { in: siteIds } };
  const [openingHours, holidays] = await Promise.all([
    prisma.workshopOpeningHour.findMany({ where }),
    prisma.workshopHoliday.findMany({ where }),
  ]);
  return new Map(
    siteIds.map((siteId) => [
      siteId,
      addWorkingDays(today, 1, {
        openingHours: openingHours.filter((h) => h.site_id === siteId),
        holidays: holidays.filter((h) => h.site_id === siteId),
      }) ?? today,
    ]),
  );
}

/**
 * AUT-3205: the mechanic's own orders for today and the next working day that are not in the active queue.
 * Read-only; no customer data and no prices.
 */
async function loadPlannedOrders(
  prisma: PrismaService,
  scope: MechanicDayOverviewScope,
  today: string,
): Promise<MechanicPlannedOrderDto[]> {
  const { tenantId, mechanicId, memberSiteIds } = scope;
  const nextDays = await nextWorkingDayBySite(
    prisma,
    tenantId,
    memberSiteIds,
    today,
  );
  const lastDay = [today, ...nextDays.values()].sort().at(-1)!;
  // Coarse window (one day of time zone slack); the exact site day is checked below.
  const from = new Date(`${addIsoDays(today, -1)}T00:00:00.000Z`);
  const until = new Date(`${addIsoDays(lastDay, 1)}T00:00:00.000Z`);

  const orders = await prisma.workshopOrder.findMany({
    where: {
      tenant_id: tenantId,
      status: { in: PLANNED_ORDER_STATUSES },
      car_with_customer_since: null,
      ...mechanicSiteWhere(memberSiteIds),
      scheduled_start_at: { gte: from, lt: until },
      OR: [
        { mechanic_id: mechanicId },
        { tasks: { some: { mechanic_id: mechanicId } } },
      ],
    },
    select: PLANNED_ORDER_SELECT,
    orderBy: [{ scheduled_start_at: 'asc' }, { createdAt: 'asc' }],
  });

  return orders.flatMap((order) => {
    const day = formatLocalDate(
      order.scheduled_start_at!,
      order.site?.timezone ?? 'Europe/Vienna',
    );
    if (day !== today && day !== nextDays.get(order.site_id!)) return [];
    const row = toPlannedOrder(order, scope);
    return row ? [{ ...row, day, isToday: day === today }] : [];
  });
}

type PlannedOrderRecord = Prisma.WorkshopOrderGetPayload<{
  select: typeof PLANNED_ORDER_SELECT;
}>;

/** An appointment without tasks yet is still the order mechanic's work. */
function toPlannedOrder(
  order: PlannedOrderRecord,
  { mechanicId, queueTaskIds }: MechanicDayOverviewScope,
): Omit<MechanicPlannedOrderDto, 'day' | 'isToday'> | null {
  const tasks = order.tasks.filter(
    (task) =>
      (task.mechanic_id ?? order.mechanic_id) === mechanicId &&
      task.status !== WorkshopTaskStatus.DONE &&
      !queueTaskIds.has(task.id),
  );
  const bareAppointment =
    order.tasks.length === 0 && order.mechanic_id === mechanicId;
  if (tasks.length === 0 && !bareAppointment) return null;
  return {
    orderId: order.id,
    orderNumber: order.order_number,
    vehicle: order.vehicle,
    bay: tasks.find((task) => task.bay)?.bay ?? order.bay,
    startAt: order.scheduled_start_at!.toISOString(),
    carArrived: order.status !== WorkshopOrderStatus.SCHEDULED,
    taskTitles: tasks.map((task) => task.title),
  };
}

/** AUT-3205: tasks completed today, with the time this mechanic booked on each. */
async function loadDoneToday(
  prisma: PrismaService,
  scope: MechanicDayOverviewScope,
  today: string,
  now: Date,
): Promise<MechanicDoneTaskDto[]> {
  const { tenantId, mechanicId, memberSiteIds } = scope;
  const tasks = await prisma.workshopTask.findMany({
    where: {
      tenant_id: tenantId,
      status: WorkshopTaskStatus.DONE,
      customer_declined_at: null,
      // Coarse window; the exact site day is checked below.
      status_changed_at: { gte: new Date(now.getTime() - 36 * 3_600_000) },
      workshop_order: {
        status: { not: WorkshopOrderStatus.CANCELLED },
        ...mechanicSiteWhere(memberSiteIds),
      },
      ...assignedTaskWhere(mechanicId),
    },
    select: {
      id: true,
      title: true,
      status_changed_at: true,
      workshop_order: {
        select: { order_number: true, vehicle: VEHICLE_SELECT },
      },
      labor_entries: {
        where: { tenant_id: tenantId, employee_id: mechanicId },
        select: { started_at: true, ended_at: true },
      },
    },
    orderBy: { status_changed_at: 'desc' },
  });

  return tasks
    .filter((task) => siteDay(task.status_changed_at) === today)
    .map((task) => ({
      taskId: task.id,
      taskTitle: task.title,
      orderNumber: task.workshop_order.order_number,
      vehicle: task.workshop_order.vehicle,
      bookedMinutes: sumLaborMinutes(task.labor_entries, now),
    }));
}

export async function loadMechanicDayOverview(
  prisma: PrismaService,
  scope: MechanicDayOverviewScope,
): Promise<{
  planned: MechanicPlannedOrderDto[];
  doneToday: MechanicDoneTaskDto[];
}> {
  const now = scope.now ?? new Date();
  const today = siteDay(now);
  const [planned, doneToday] = await Promise.all([
    loadPlannedOrders(prisma, scope, today),
    loadDoneToday(prisma, scope, today, now),
  ]);
  return { planned, doneToday };
}
