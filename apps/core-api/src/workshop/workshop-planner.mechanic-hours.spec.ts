import { describe, expect, it, vi } from 'vitest';
import { EmployeeRole, LeaveDayPart, Prisma } from '@prisma/client';
import { DEFAULT_OPENING_HOURS } from './workshop-hours.defaults.js';
import { loadMechanicFreeMinutes } from './workshop-planner.mechanic-hours.js';

const OPENINGS = DEFAULT_OPENING_HOURS.map((day) => ({
  id: `h-${day.weekday}`,
  tenant_id: 'tenant-1',
  site_id: 'site-1',
  weekday: day.weekday,
  is_closed: day.isClosed,
  open_time: day.openTime,
  close_time: day.closeTime,
  break_start: null,
  break_end: null,
}));

// Pure fixture dates: `now` is injected, nothing reads the real clock.
const NOW = new Date('2027-01-04T06:00:00.000Z');
const FRIDAY = '2027-01-08';
const SATURDAY = '2027-01-09';
const MONDAY = '2027-01-11';

/** Monday to Friday, 8 net hours. */
function mechanic(id: string, siteId: string | null = null) {
  return {
    id,
    name: id,
    is_active: true,
    role: EmployeeRole.MECHANIC,
    workSchedules: [
      {
        effective_from: new Date('2026-01-01T00:00:00.000Z'),
        site_id: siteId,
        days: [1, 2, 3, 4, 5].map((weekday) => ({
          weekday,
          is_working: true,
          start_time: '08:00',
          end_time: '16:30',
          break_minutes: 30,
        })),
      },
    ],
  };
}

function leave(
  employeeId: string,
  date: string,
  dayPart: LeaveDayPart = LeaveDayPart.FULL,
) {
  const day = new Date(`${date}T00:00:00.000Z`);
  return {
    employee_id: employeeId,
    start_on: day,
    end_on: day,
    day_part: dayPart,
  };
}

function order(date: string, laborHours: number) {
  return {
    id: 'order-1',
    order_number: 'WO-1',
    status: 'SCHEDULED',
    bay_id: null,
    mechanic_id: null,
    scheduled_start_at: new Date(`${date}T07:00:00.000Z`),
    scheduled_end_at: new Date(`${date}T08:00:00.000Z`),
    vehicle: { plate: null },
    tasks: [{ line_items: [{ quantity: new Prisma.Decimal(laborHours) }] }],
  };
}

function build(rows: {
  employees?: unknown[];
  leaves?: unknown[];
  orders?: unknown[];
  holds?: unknown[];
  events?: unknown[];
}) {
  const findMany = (result: unknown[] = []) =>
    vi.fn<(args: unknown) => Promise<unknown[]>>().mockResolvedValue(result);
  return {
    domainEvent: { findMany: findMany(rows.events) },
    employee: { findMany: findMany(rows.employees) },
    employeeProductivity: { findMany: findMany([]) },
    leaveRequest: { findMany: findMany(rows.leaves) },
    workshopOrder: { findMany: findMany(rows.orders) },
    workshopBookingRequest: { findMany: findMany(rows.holds) },
  };
}

function load(db: ReturnType<typeof build>, date: string) {
  return loadMechanicFreeMinutes(db as never, {
    tenantId: 'tenant-1',
    siteId: 'site-1',
    timeZone: 'Europe/Vienna',
    openingHours: OPENINGS,
    holidays: [],
    range: {
      from: new Date(`${date}T07:00:00.000Z`),
      to: new Date(`${date}T08:00:00.000Z`),
    },
    now: NOW,
  });
}

describe('loadMechanicFreeMinutes (AUT-3825)', () => {
  it('is zero when every mechanic is on leave', async () => {
    const db = build({
      employees: [mechanic('a'), mechanic('b')],
      leaves: [leave('a', MONDAY), leave('b', MONDAY)],
    });

    expect((await load(db, MONDAY))?.get(MONDAY)).toBe(0);
  });

  it('is zero on a Saturday nobody is scheduled for', async () => {
    const db = build({ employees: [mechanic('a')] });

    expect((await load(db, SATURDAY))?.get(SATURDAY)).toBe(0);
  });

  it('halves a mechanic on half-day leave', async () => {
    const db = build({
      employees: [mechanic('a')],
      leaves: [leave('a', FRIDAY, LeaveDayPart.MORNING)],
    });

    expect((await load(db, FRIDAY))?.get(FRIDAY)).toBe(4 * 60);
  });

  it('subtracts planned labor without a bay or mechanic and online holds', async () => {
    const db = build({
      employees: [mechanic('a')],
      orders: [order(MONDAY, 5)],
      holds: [
        {
          id: 'hold-1',
          customer_name: 'Customer',
          bay_id: 'bay-1',
          scheduled_start_at: new Date(`${MONDAY}T12:00:00.000Z`),
          scheduled_end_at: new Date(`${MONDAY}T14:00:00.000Z`),
        },
      ],
    });

    expect((await load(db, MONDAY))?.get(MONDAY)).toBe(60);
  });

  it('keeps finished work booked, also a walk-in completed that day', async () => {
    const planned = { ...order(MONDAY, 3), status: 'COMPLETED' };
    const walkIn = {
      ...order(MONDAY, 2),
      id: 'order-2',
      status: 'INVOICED',
      scheduled_start_at: null,
      scheduled_end_at: null,
    };
    const db = build({
      employees: [mechanic('a')],
      orders: [planned, walkIn],
      events: [
        {
          entity_id: 'order-2',
          occurred_at: new Date(`${MONDAY}T09:00:00.000Z`),
          payload: { from_status: 'IN_PROGRESS', to_status: 'COMPLETED' },
        },
      ],
    });

    expect((await load(db, MONDAY))?.get(MONDAY)).toBe(3 * 60);
  });

  it('gives no rule for a site without mechanics and reads no orders', async () => {
    const db = build({});

    expect(await load(db, MONDAY)).toBeUndefined();
    expect(db.workshopOrder.findMany).not.toHaveBeenCalled();
  });

  it('gives no rule when the only mechanics belong to another site', async () => {
    const db = build({ employees: [mechanic('a', 'site-2')] });

    expect(await load(db, MONDAY)).toBeUndefined();
  });

  it('limits every query to the tenant and site', async () => {
    const db = build({ employees: [mechanic('a')] });

    await load(db, MONDAY);

    for (const query of [
      db.domainEvent.findMany,
      db.employee.findMany,
      db.leaveRequest.findMany,
      db.workshopOrder.findMany,
      db.workshopBookingRequest.findMany,
    ]) {
      expect(query).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: 'tenant-1' }),
        }),
      );
    }
    for (const query of [
      db.domainEvent.findMany,
      db.workshopOrder.findMany,
      db.workshopBookingRequest.findMany,
    ]) {
      expect(query).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ site_id: 'site-1' }),
        }),
      );
    }
  });
});
