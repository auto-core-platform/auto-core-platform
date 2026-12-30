import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';
import { INestApplication } from '@nestjs/common';
import {
  EmployeeRole,
  LeaveRequestStatus,
  WorkshopLineItemType,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SystemPrismaService } from '../src/prisma/system-prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createMemberBearer,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestEmployee,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type CapacityWeek = {
  timezone: string;
  today: string;
  weekStart: string;
  openFromThisWeek: {
    totalHours: number;
    countedOnDate: string | null;
    orders: { orderNumber: string }[];
  } | null;
  days: Array<{
    date: string;
    isClosed: boolean;
    capacityHours: number;
    bookedHours: number;
    availableHours: number;
    freeHours: number;
    utilizationPercent: number | null;
  }>;
  mechanics: Array<{
    id: string;
    name: string;
    days: Array<{
      date: string;
      capacityHours: number;
      bookedHours: number;
      freeHours: number;
      isOverbooked: boolean;
      overloadHours: number;
      absence: 'LEAVE' | null;
      orders: Array<{ orderNumber: string }>;
    }>;
  }>;
  unassignedMechanic: Array<{
    date: string;
    bookedHours: number;
    orders: Array<{ orderNumber: string }>;
  }>;
  totals: {
    availableHours: number;
    bookedHours: number;
    freeHours: number;
    utilizationPercent: number | null;
  };
  unassigned: Array<{
    date: string;
    capacityHours: number;
    bookedHours: number;
    freeHours: number;
    isOverbooked: boolean;
    orders: Array<{ orderNumber: string; plannedLaborHours: number }>;
  }>;
  bays: Array<{
    name: string;
    isActive: boolean;
    days: Array<{
      date: string;
      capacityHours: number;
      bookedHours: number;
      freeHours: number;
      isOverbooked: boolean;
      overloadHours: number;
      orders: Array<{
        orderNumber: string;
        plate: string | null;
        plannedLaborHours: number;
        occupancyKind: string;
        customerName: string | null;
        carriedOverFrom: string | null;
      }>;
    }>;
  }>;
};

// Mon 2026-10-12 to Sun 2026-10-18 (Vienna is on CEST); 08:00 local is 06:00Z.
const WEEK_START = '2026-10-12';

describe('Workshop capacity week (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let authToken: string;
  let tenantId: string;
  let demoBearer: string | undefined;
  let demoAccessRequestId: string | undefined;
  let tenantResult: Awaited<ReturnType<typeof createTestTenant>>;
  let prisma: PrismaService;
  let siteId: string;
  let vehicleId: string;
  let bayOneId: string;
  let bayTwoId: string;
  let otherTenantId: string;
  let otherTenantSiteId: string;
  let secondSiteId: string;
  let mechanicId: string;

  beforeAll(async () => {
    app = await createE2eApp();

    basePrisma = app.get(PrismaService);
    const testTenant = await createTestTenant(basePrisma, 'workshop-capacity');
    tenantResult = testTenant;
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    authToken = createTestAuthToken(app.get(AuthService), testTenant);

    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'VW',
        model: 'Golf',
        year: 2021,
        plate: 'W-CAP-1',
        vin: `VIN-CAP-${Date.now()}`,
      },
    });
    vehicleId = vehicle.id;

    bayOneId = (
      await prisma.bay.create({
        data: {
          tenant_id: tenantId,
          name: 'Bay 1',
          site_id: siteId,
          is_active: true,
          sort_order: 1,
        },
      })
    ).id;
    bayTwoId = (
      await prisma.bay.create({
        data: {
          tenant_id: tenantId,
          name: 'Bay 2',
          site_id: siteId,
          is_active: true,
          sort_order: 2,
        },
      })
    ).id;
    const retiredBay = await prisma.bay.create({
      data: {
        tenant_id: tenantId,
        name: 'Bay Retired',
        site_id: siteId,
        is_active: false,
        sort_order: 3,
      },
    });

    await createOrder({
      orderNumber: 'WO-CAP-1',
      bayId: bayOneId,
      status: WorkshopOrderStatus.SCHEDULED,
      scheduledStartAt: '2026-10-12T06:00:00.000Z',
      laborHours: ['2.5'],
    });
    await createOrder({
      orderNumber: 'WO-CAP-2',
      bayId: bayOneId,
      status: WorkshopOrderStatus.INTAKE,
      scheduledStartAt: '2026-10-12T09:00:00.000Z',
      laborHours: ['1', '3'],
    });
    await createOrder({
      orderNumber: 'WO-CAP-3',
      bayId: bayTwoId,
      status: WorkshopOrderStatus.IN_PROGRESS,
      scheduledStartAt: '2026-10-13T06:00:00.000Z',
      laborHours: ['10'],
    });
    await createOrder({
      orderNumber: 'WO-CAP-4',
      bayId: bayTwoId,
      status: WorkshopOrderStatus.SCHEDULED,
      scheduledStartAt: '2026-10-17T07:00:00.000Z',
      laborHours: ['1.5'],
    });
    await createOrder({
      orderNumber: 'WO-CAP-5',
      bayId: bayOneId,
      status: WorkshopOrderStatus.COMPLETED,
      // 15:00 local, after WO-CAP-2 has left the bay.
      scheduledStartAt: '2026-10-12T13:00:00.000Z',
      laborHours: ['1'],
    });
    await createOrder({
      orderNumber: 'WO-CAP-CANCEL',
      bayId: bayOneId,
      status: WorkshopOrderStatus.CANCELLED,
      scheduledStartAt: '2026-10-12T11:00:00.000Z',
      laborHours: ['2'],
    });
    await createOrder({
      orderNumber: 'WO-CAP-6',
      bayId: retiredBay.id,
      status: WorkshopOrderStatus.SCHEDULED,
      scheduledStartAt: '2026-10-12T06:00:00.000Z',
      laborHours: ['5'],
    });

    await createOrder({
      orderNumber: 'WO-CAP-7',
      bayId: null,
      status: WorkshopOrderStatus.INTAKE,
      scheduledStartAt: `${WEEK_START}T07:00:00.000Z`,
      laborHours: ['0.4'],
    });

    // Friday before WEEK_START, still in progress.
    await createOrder({
      orderNumber: 'WO-CAP-CARRY',
      bayId: bayTwoId,
      status: WorkshopOrderStatus.IN_PROGRESS,
      scheduledStartAt: '2026-10-09T10:00:00.000Z',
      laborHours: ['2', '0.5'],
    });

    const secondLegalEntity = await prisma.legalEntity.create({
      data: {
        tenant_id: tenantId,
        name: `Capacity second site ${Date.now()}`,
        country_iso: 'AT',
        is_active: true,
      },
    });
    secondSiteId = (
      await prisma.site.create({
        data: {
          tenant_id: tenantId,
          legal_entity_id: secondLegalEntity.id,
          code: 'SECOND',
          name: 'Second site',
          timezone: 'Europe/Vienna',
          slot_minutes: 30,
          holiday_country_iso: 'AT',
          is_active: true,
        },
      })
    ).id;
    const secondSiteBay = await prisma.bay.create({
      data: {
        tenant_id: tenantId,
        name: 'Remote Bay',
        site_id: secondSiteId,
        is_active: true,
        sort_order: 1,
      },
    });
    await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: secondSiteId,
        order_number: 'WO-CAP-SITE2',
        status: WorkshopOrderStatus.SCHEDULED,
        vehicle_id: vehicleId,
        bay_id: secondSiteBay.id,
        odometer: 1000,
        fuel_level: 50,
        scheduled_start_at: new Date('2026-10-12T06:00:00.000Z'),
        scheduled_end_at: new Date('2026-10-12T07:00:00.000Z'),
        tasks: {
          create: [
            {
              title: 'Other site work',
              line_items: {
                create: [
                  {
                    type: WorkshopLineItemType.LABOR,
                    item_no: 'LAB-SITE2',
                    description: 'Other site labor',
                    quantity: '3',
                    unit_price: '120.00',
                  },
                ],
              },
            },
          ],
        },
      },
    });

    // Mechanic with an 8 h schedule (08:00-16:30, 30 min break), WO-CAP-1 assigned,
    // booked leave Tue-Wed and a cancelled leave on Thursday.
    const mechanic = await prisma.employee.create({
      data: {
        tenant_id: tenantId,
        name: 'Capacity Mechanic',
        role: EmployeeRole.MECHANIC,
        is_active: true,
      },
    });
    mechanicId = mechanic.id;
    await prisma.employeeWorkSchedule.create({
      data: {
        tenant_id: tenantId,
        employee_id: mechanicId,
        effective_from: new Date('2026-01-01T00:00:00.000Z'),
        days: {
          create: Array.from({ length: 7 }, (_, index) => ({
            weekday: index + 1,
            is_working: index < 5,
            start_time: index < 5 ? '08:00' : null,
            end_time: index < 5 ? '16:30' : null,
            break_minutes: index < 5 ? 30 : 0,
          })),
        },
      },
    });
    await prisma.leaveRequest.create({
      data: {
        tenant_id: tenantId,
        employee_id: mechanicId,
        start_on: new Date('2026-10-13T00:00:00.000Z'),
        end_on: new Date('2026-10-14T00:00:00.000Z'),
        status: LeaveRequestStatus.BOOKED,
        minutes_charged: 960,
      },
    });
    await prisma.leaveRequest.create({
      data: {
        tenant_id: tenantId,
        employee_id: mechanicId,
        start_on: new Date('2026-10-15T00:00:00.000Z'),
        end_on: new Date('2026-10-15T00:00:00.000Z'),
        status: LeaveRequestStatus.CANCELLED,
        minutes_charged: 0,
      },
    });
    await prisma.workshopOrder.updateMany({
      where: { tenant_id: tenantId, order_number: 'WO-CAP-1' },
      data: { mechanic_id: mechanicId },
    });
    await seedTestEmployee(prisma, {
      tenantId,
      name: 'Inactive Capacity Mechanic',
      role: EmployeeRole.MECHANIC,
      isActive: false,
    });

    const otherTenant = await createTestTenant(
      basePrisma,
      'workshop-capacity-other',
    );
    otherTenantId = otherTenant.tenantId;
    otherTenantSiteId = await resolveTestMainSiteId(basePrisma, otherTenantId);
    const otherPrisma = createTenantAwarePrisma(basePrisma, otherTenantId);
    await seedTestEmployee(otherPrisma, {
      tenantId: otherTenantId,
      name: 'Foreign Capacity Mechanic',
      role: EmployeeRole.MECHANIC,
    });
    const otherTenantVehicle = await otherPrisma.vehicle.create({
      data: {
        tenant_id: otherTenantId,
        make: 'Audi',
        model: 'A4',
        year: 2020,
        plate: 'OTHER-1',
        vin: `VIN-CAP-OTHER-${Date.now()}`,
      },
    });
    const otherTenantBay = await otherPrisma.bay.create({
      data: {
        tenant_id: otherTenantId,
        name: 'Foreign Bay',
        site_id: otherTenantSiteId,
        is_active: true,
        sort_order: 1,
      },
    });
    await otherPrisma.workshopOrder.create({
      data: {
        tenant_id: otherTenantId,
        site_id: otherTenantSiteId,
        order_number: 'WO-CAP-TENANT2',
        status: WorkshopOrderStatus.SCHEDULED,
        vehicle_id: otherTenantVehicle.id,
        bay_id: otherTenantBay.id,
        odometer: 1000,
        fuel_level: 50,
        scheduled_start_at: new Date('2026-10-12T06:00:00.000Z'),
        scheduled_end_at: new Date('2026-10-12T07:00:00.000Z'),
        tasks: {
          create: [
            {
              title: 'Foreign work',
              line_items: {
                create: [
                  {
                    type: WorkshopLineItemType.LABOR,
                    item_no: 'LAB-TENANT2',
                    description: 'Foreign labor',
                    quantity: '3',
                    unit_price: '120.00',
                  },
                ],
              },
            },
          ],
        },
      },
    });
  });

  afterAll(async () => {
    if (demoAccessRequestId) {
      const systemPrisma = app.get(SystemPrismaService);
      await systemPrisma.landingDemoSignInGrant.deleteMany({
        where: { access_request_id: demoAccessRequestId },
      });
      await systemPrisma.landingDemoAccessRequest.deleteMany({
        where: { id: demoAccessRequestId },
      });
    }
    if (tenantId) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    if (otherTenantId) {
      await cleanupTestTenantGraph(basePrisma, otherTenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  async function createOrder(input: {
    orderNumber: string;
    bayId: string | null;
    status: WorkshopOrderStatus;
    scheduledStartAt: string | null;
    laborHours: string[];
    /** Appointment length; defaults to the labor hours. */
    appointmentHours?: number;
  }) {
    const start = input.scheduledStartAt
      ? new Date(input.scheduledStartAt)
      : null;
    const appointmentHours =
      input.appointmentHours ??
      input.laborHours.reduce((sum, hours) => sum + Number(hours), 0);
    return prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        order_number: input.orderNumber,
        status: input.status,
        vehicle_id: vehicleId,
        bay_id: input.bayId,
        odometer: 1000,
        fuel_level: 50,
        scheduled_start_at: start,
        scheduled_end_at: start
          ? new Date(start.getTime() + appointmentHours * 60 * 60 * 1000)
          : null,
        tasks: {
          create: [
            {
              title: 'Service',
              line_items: {
                create: [
                  ...input.laborHours.map((hours, index) => ({
                    type: WorkshopLineItemType.LABOR,
                    item_no: `LAB-${index}`,
                    description: 'Labor',
                    quantity: hours,
                    unit_price: '120.00',
                  })),
                  {
                    type: WorkshopLineItemType.PART,
                    part_execution_status: null,
                    item_no: 'PART-1',
                    description: 'Oil filter',
                    quantity: '3',
                    unit_price: '10.00',
                  },
                ],
              },
            },
          ],
        },
      },
    });
  }

  async function getWeek(query = ''): Promise<CapacityWeek> {
    const res = await request(app.getHttpServer())
      .get(`/api/workshop/capacity${query}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    return res.body as CapacityWeek;
  }

  function pinClock(now: string) {
    jest.useFakeTimers({
      now: new Date(now),
      doNotFake: [
        'nextTick',
        'setImmediate',
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'hrtime',
        'performance',
      ],
    });
  }

  function cell(week: CapacityWeek, bayName: string, date: string) {
    const bay = week.bays.find((item) => item.name === bayName);
    const found = bay?.days.find((item) => item.date === date);
    if (!found) {
      throw new Error(`No cell for ${bayName} on ${date}`);
    }
    return found;
  }

  it('returns Monday to Sunday for the week that contains weekStart', async () => {
    const week = await getWeek(`?weekStart=2026-10-14`);

    expect(week.weekStart).toBe(WEEK_START);
    expect(week.timezone).toBe('Europe/Vienna');
    expect(week.days.map((day) => day.date)).toEqual([
      '2026-10-12',
      '2026-10-13',
      '2026-10-14',
      '2026-10-15',
      '2026-10-16',
      '2026-10-17',
      new Date(Date.parse(`${WEEK_START}T00:00:00Z`) + 6 * 86_400_000)
        .toISOString()
        .slice(0, 10),
    ]);
    expect(week.days[0]).toMatchObject({ isClosed: false, capacityHours: 9.5 });
    expect(week.days[5]).toMatchObject({ isClosed: false, capacityHours: 4 });
    expect(week.days[6]).toMatchObject({ isClosed: true, capacityHours: 0 });
  });

  it('lists active bays of the active site plus a retired bay that still carries orders, in sort order (AUT-2136)', async () => {
    const week = await getWeek(`?weekStart=${WEEK_START}`);

    expect(week.bays.map((bay) => [bay.name, bay.isActive])).toEqual([
      ['Bay 1', true],
      ['Bay 2', true],
      ['Bay Retired', false],
    ]);
    const retired = week.bays[2].days[0].orders.map((o) => o.orderNumber);
    expect(retired).toEqual(['WO-CAP-6']);
    // A retired bay offers no capacity: nothing free, never overbooked.
    expect(week.bays[2].days[0]).toMatchObject({
      capacityHours: 0,
      freeHours: 0,
      isOverbooked: false,
    });
  });

  it('sums labor hours per bay and day and reports the free hours left', async () => {
    const week = await getWeek(`?weekStart=${WEEK_START}`);
    const monday = cell(week, 'Bay 1', '2026-10-12');

    expect(monday).toMatchObject({
      capacityHours: 9.5,
      bookedHours: 7.5,
      freeHours: 2,
      isOverbooked: false,
    });
    expect(monday.orders.map((order) => order.orderNumber)).toEqual([
      'WO-CAP-1',
      'WO-CAP-2',
      'WO-CAP-5',
    ]);
    expect(monday.orders[0]).toMatchObject({
      plate: 'W-CAP-1',
      plannedLaborHours: 2.5,
    });
  });

  it('AUT-3844: marks only the order whose moved appointment the customer has not been told about', async () => {
    // A week of its own, so the totals of the other tests stay as they are.
    const pending = await createOrder({
      orderNumber: 'WO-CAP-NOTICE',
      bayId: bayOneId,
      status: WorkshopOrderStatus.SCHEDULED,
      scheduledStartAt: '2026-11-03T07:00:00.000Z',
      laborHours: ['1'],
    });
    const informed = await createOrder({
      orderNumber: 'WO-CAP-INFORMED',
      bayId: bayTwoId,
      status: WorkshopOrderStatus.SCHEDULED,
      scheduledStartAt: '2026-11-03T07:00:00.000Z',
      laborHours: ['1'],
    });
    await prisma.workshopOrder.update({
      where: { id: pending.id },
      data: {
        reschedule_notice_from_start_at: new Date('2026-11-02T07:00:00.000Z'),
      },
    });
    try {
      const week = await getWeek('?weekStart=2026-11-02');

      expect(cell(week, 'Bay 1', '2026-11-03').orders[0]).toMatchObject({
        orderNumber: 'WO-CAP-NOTICE',
        customerNotInformed: true,
      });
      expect(cell(week, 'Bay 2', '2026-11-03').orders[0]).not.toHaveProperty(
        'customerNotInformed',
      );
    } finally {
      await prisma.workshopOrder.deleteMany({
        where: { tenant_id: tenantId, id: { in: [pending.id, informed.id] } },
      });
    }
  });

  it('flags a cell as overbooked when planned hours exceed the open window', async () => {
    const week = await getWeek(`?weekStart=${WEEK_START}`);

    // 08:00-18:00 local with 10 h labor: 9 h inside the opening hours.
    expect(cell(week, 'Bay 2', '2026-10-13')).toMatchObject({
      capacityHours: 9.5,
      bookedHours: 9,
      freeHours: 0.5,
      isOverbooked: true,
      overloadHours: 1,
    });
  });

  it('AUT-3824: counts how long the bay is occupied, not the labor hours', async () => {
    const appointment = await createOrder({
      orderNumber: 'WO-CAP-3824',
      bayId: bayOneId,
      status: WorkshopOrderStatus.SCHEDULED,
      // 08:00-16:00 local on Thursday of the week.
      scheduledStartAt: '2026-10-15T06:00:00.000Z',
      laborHours: ['6'],
      appointmentHours: 8,
    });
    try {
      const week = await getWeek(`?weekStart=${WEEK_START}`);

      expect(cell(week, 'Bay 1', '2026-10-15')).toMatchObject({
        bookedHours: 8,
        freeHours: 1.5,
        isOverbooked: false,
      });
    } finally {
      await prisma.workshopOrder.delete({ where: { id: appointment.id } });
    }
  });

  it.each([
    ['07:00', '05', 9.5],
    ['12:00', '10', 5],
    ['16:30', '14', 0.5],
  ])(
    'AUT-3837: at %s local time today offers at most the hours still ahead',
    async (time, utcHour, hoursAhead) => {
      // Tuesday of the fixed week; Vienna is UTC+2.
      pinClock(`2026-10-13T${utcHour}:${time.slice(3)}:00.000Z`);
      try {
        const week = await getWeek(`?weekStart=${WEEK_START}`);
        const active = week.bays.filter((bay) => bay.isActive);

        for (const row of [...active, ...week.mechanics]) {
          expect(row.days[1].freeHours).toBeLessThanOrEqual(hoursAhead);
        }
        expect(week.days[1].freeHours).toBeLessThanOrEqual(
          hoursAhead * active.length,
        );
        // Monday has passed: the week sum counts from Tuesday on.
        const fromToday = week.days
          .slice(1)
          .reduce((sum, day) => sum + day.availableHours, 0);
        expect(week.totals.freeHours).toBeLessThanOrEqual(fromToday);
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it('uses the shortened Saturday window', async () => {
    const week = await getWeek(`?weekStart=${WEEK_START}`);

    expect(cell(week, 'Bay 2', '2026-10-17')).toMatchObject({
      capacityHours: 4,
      bookedHours: 1.5,
      freeHours: 2.5,
      isOverbooked: false,
    });
  });

  it('AUT-1905: returns pooled day and week totals from the API', async () => {
    const week = await getWeek(`?weekStart=${WEEK_START}`);
    // AUT-1903: the one active mechanic (8 h net) limits the pooled hours; leave
    // on Tue/Wed and the Saturday day off leave nothing available.
    expect(week.days[0]).toMatchObject({
      availableHours: 8,
      mechanicCount: 1,
      presentMechanicCount: 1,
      absentMechanicNames: [],
    });
    expect(week.days[1]).toMatchObject({
      availableHours: 0,
      mechanicCount: 1,
      presentMechanicCount: 0,
      absentMechanicNames: ['Capacity Mechanic'],
    });
    expect(week.days[5]).toMatchObject({
      availableHours: 0,
      presentMechanicCount: 0,
    });
    expect(week.days[0].freeHours).toBe(
      Math.max(0, week.days[0].availableHours - week.days[0].bookedHours),
    );
    expect(week.days[0].utilizationPercent).toBe(
      Math.round(
        (week.days[0].bookedHours / week.days[0].availableHours) * 1000,
      ) / 10,
    );
    expect(week.days[6]).toMatchObject({
      availableHours: 0,
      utilizationPercent: null,
    });
    const sum = (pick: (day: CapacityWeek['days'][number]) => number) =>
      Math.round(week.days.reduce((total, day) => total + pick(day), 0) * 100) /
      100;
    expect(week.totals.availableHours).toBe(sum((d) => d.availableHours));
    expect(week.totals.bookedHours).toBe(sum((d) => d.bookedHours));
  });

  it('lists active orders without a bay in the unassigned row and counts them in the day total', async () => {
    const week = await getWeek(`?weekStart=${WEEK_START}`);

    expect(week.unassigned).toHaveLength(week.days.length);
    expect(week.unassigned[0]).toMatchObject({
      date: WEEK_START,
      capacityHours: 0,
      bookedHours: 0.4,
      freeHours: 0,
      isOverbooked: false,
    });
    expect(week.unassigned[0].orders.map((o) => o.orderNumber)).toEqual([
      'WO-CAP-7',
    ]);
    expect(week.unassigned[1].orders).toEqual([]);
    // Bay 1 (7.5 h) + retired bay (5 h) + unassigned (0.4 h).
    expect(week.days[0].bookedHours).toBe(12.9);
    expect(week.days[1].bookedHours).toBe(10);
    expect(
      week.bays.flatMap((bay) => bay.days.flatMap((d) => d.orders)),
    ).not.toContainEqual(expect.objectContaining({ orderNumber: 'WO-CAP-7' }));
  });

  it('lists the mechanic with scheduled hours, booked hours and booked leave as absence (AUT-1904)', async () => {
    const week = await getWeek(`?weekStart=${WEEK_START}`);
    const row = week.mechanics.find((item) => item.id === mechanicId);

    expect(row?.name).toBe('Capacity Mechanic');
    // Monday: 8 h from the schedule, WO-CAP-1 books 2.5 h.
    expect(row?.days[0]).toMatchObject({
      capacityHours: 8,
      bookedHours: 2.5,
      freeHours: 5.5,
      isOverbooked: false,
      absence: null,
    });
    expect(row?.days[0].orders.map((o) => o.orderNumber)).toEqual(['WO-CAP-1']);
    // Tuesday and Wednesday: booked leave; the cancelled Thursday leave does not count.
    expect(row?.days[1]).toMatchObject({ capacityHours: 0, absence: 'LEAVE' });
    expect(row?.days[2]).toMatchObject({ capacityHours: 0, absence: 'LEAVE' });
    expect(row?.days[3]).toMatchObject({ capacityHours: 8, absence: null });
    // Saturday and Sunday are no working days in the schedule.
    expect(row?.days[5]).toMatchObject({ capacityHours: 0, absence: null });
  });

  it('AUT-4144: gives the planner the same free minutes per mechanic and day as the capacity grid', async () => {
    const week = await getWeek(`?weekStart=${WEEK_START}`);
    // Monday and Tuesday local (CEST).
    const planner = await request(app.getHttpServer())
      .get(
        '/api/workshop/planner?from=2026-10-11T22:00:00.000Z&to=2026-10-13T22:00:00.000Z',
      )
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const dates = [WEEK_START, '2026-10-13'];
    const expected = week.mechanics.flatMap((mechanic) =>
      mechanic.days
        .filter((day) => dates.includes(day.date))
        .map((day) => ({
          mechanicId: mechanic.id,
          date: day.date,
          freeMinutes: Math.round(day.freeHours * 60),
          orderCount: day.orders.length,
        })),
    );
    const { mechanicDays } = planner.body as { mechanicDays: unknown[] };
    expect(mechanicDays).toEqual(expected);
    // 8 h from the schedule minus 2.5 h booked; booked leave on Tuesday.
    expect(mechanicDays).toContainEqual({
      mechanicId,
      date: WEEK_START,
      freeMinutes: 330,
      orderCount: 1,
    });
    expect(mechanicDays).toContainEqual({
      mechanicId,
      date: '2026-10-13',
      freeMinutes: 0,
      orderCount: 0,
    });
  });

  it('AUT-3835: shows an open leave request without name or reason and changes hours only on approval', async () => {
    const before = (await getWeek(`?weekStart=${WEEK_START}`)).days[0];
    const request = await prisma.leaveRequest.create({
      data: {
        tenant_id: tenantId,
        employee_id: mechanicId,
        start_on: new Date(`${WEEK_START}T00:00:00.000Z`),
        end_on: new Date(`${WEEK_START}T00:00:00.000Z`),
        status: LeaveRequestStatus.REQUESTED,
        minutes_charged: 480,
        note: 'Family matter',
      },
    });
    try {
      const open = (await getWeek(`?weekStart=${WEEK_START}`)).days[0];
      expect(open).toEqual({
        ...before,
        pendingLeave: { count: 1, hours: 8 },
      });
      expect(JSON.stringify(open)).not.toMatch(/Capacity Mechanic|Family/);

      await prisma.leaveRequest.update({
        where: { id: request.id },
        data: { status: LeaveRequestStatus.BOOKED },
      });
      const approved = (await getWeek(`?weekStart=${WEEK_START}`)).days[0];
      expect(approved).toMatchObject({
        availableHours: 0,
        pendingLeave: null,
      });
    } finally {
      await prisma.leaveRequest.delete({ where: { id: request.id } });
    }
  });

  it('collects orders without a mechanic in their own row and leaves out inactive and foreign mechanics (AUT-1904)', async () => {
    const week = await getWeek(`?weekStart=${WEEK_START}`);
    const withoutMechanic = week.unassignedMechanic.flatMap((day) =>
      day.orders.map((o) => o.orderNumber),
    );

    expect(week.unassignedMechanic).toHaveLength(week.days.length);
    expect(withoutMechanic).toContain('WO-CAP-2');
    expect(withoutMechanic).not.toContain('WO-CAP-1');
    expect(week.mechanics.map((item) => item.name)).toEqual([
      'Capacity Mechanic',
    ]);
    expect(JSON.stringify(week)).not.toContain('Foreign Capacity Mechanic');
  });

  describe('online booking holds (AUT-2515)', () => {
    async function createHold(input: {
      bayId: string;
      start: string;
      end: string;
      expiresInMs: number;
      status?: 'HELD' | 'REJECTED';
    }) {
      const type = await prisma.workshopAppointmentType.create({
        data: {
          tenant_id: tenantId,
          name: `Hold type ${Date.now()}-${Math.random()}`,
          default_duration_minutes: 60,
        },
      });
      return prisma.workshopBookingRequest.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          status: input.status ?? 'HELD',
          appointment_type_id: type.id,
          customer_name: 'Hold Kunde',
          email: 'hold@example.com',
          email_normalized: 'hold@example.com',
          plate: 'W-HOLD',
          plate_normalized: 'WHOLD',
          bay_id: input.bayId,
          scheduled_start_at: new Date(input.start),
          scheduled_end_at: new Date(input.end),
          hold_expires_at: new Date(Date.now() + input.expiresInMs),
          pending_expires_at: new Date(Date.now() + input.expiresInMs),
        },
      });
    }

    /** A Wednesday about five weeks ahead, so create/slot rules (no past starts) apply unchanged. */
    function futureHoldDay() {
      const day = new Date(Date.now() + 35 * 86_400_000);
      day.setUTCDate(day.getUTCDate() + ((3 - day.getUTCDay() + 7) % 7));
      const iso = day.toISOString().slice(0, 10);
      return {
        iso,
        at: (hour: number) =>
          `${iso}T${String(hour).padStart(2, '0')}:00:00.000Z`,
      };
    }

    async function getWeekAs(bearer: string, weekStart: string) {
      const res = await request(app.getHttpServer())
        .get(`/api/workshop/capacity?weekStart=${weekStart}`)
        .set('Authorization', bearer)
        .expect(200);
      return res.body as CapacityWeek;
    }

    it('AUT-3845: the reported block window is what a move is checked against', async () => {
      const day = futureHoldDay();
      // Retry-safe, and free of what other tests of this block put on that day.
      await prisma.workshopBookingRequest.deleteMany({
        where: { bay_id: bayTwoId },
      });
      // 08:00 to 16:00 with only 2 labor hours.
      const standing = await createOrder({
        orderNumber: `AUT3845-A-${Date.now()}`,
        bayId: bayTwoId,
        status: 'SCHEDULED',
        scheduledStartAt: day.at(8),
        laborHours: ['2'],
        appointmentHours: 8,
      });
      const mover = await createOrder({
        orderNumber: `AUT3845-B-${Date.now()}`,
        bayId: null,
        status: 'SCHEDULED',
        scheduledStartAt: day.at(14),
        laborHours: ['2'],
      });
      const bearer = `Bearer ${authToken}`;

      const week = await getWeekAs(bearer, day.iso);
      const [reported] = week.bays
        .find((bay) => bay.name === 'Bay 2')!
        .days.find((item) => item.date === day.iso)!.orders;
      expect(reported).toMatchObject({
        orderId: standing.id,
        scheduledEndAt: day.at(16),
        blocksFrom: day.at(8),
        blocksUntil: day.at(16),
      });

      const move = (startHour: number) =>
        request(app.getHttpServer())
          .patch(`/api/workshop/orders/${mover.id}`)
          .set('Authorization', bearer)
          .send({
            bayId: bayTwoId,
            scheduledStartAt: day.at(startHour),
            scheduledEndAt: day.at(startHour + 2),
          });
      const refused = await move(14).expect(409);
      expect(refused.body).toMatchObject({
        code: 'WORKSHOP_BAY_OCCUPIED',
        orderNumber: standing.order_number,
        startAt: day.at(8),
        endAt: day.at(16),
      });
      await move(16).expect(200);

      await prisma.workshopOrder.updateMany({
        where: { id: { in: [standing.id, mover.id] } },
        data: { status: 'CANCELLED' },
      });
    });

    it('keeps capacity, planner and slot search in line and never frees a bay whose create fails with the hold code', async () => {
      const day = futureHoldDay();
      // Retry-safe: a CI retry must not see the hold of the failed first attempt.
      await prisma.workshopBookingRequest.deleteMany({
        where: { bay_id: bayTwoId },
      });
      await createHold({
        bayId: bayTwoId,
        start: day.at(9),
        end: day.at(11),
        expiresInMs: 60 * 60_000,
      });
      const bearer = `Bearer ${authToken}`;

      // Capacity: the held window is booked on that bay and day.
      const week = await getWeekAs(bearer, day.iso);
      const capCell = week.bays
        .find((bay) => bay.name === 'Bay 2')
        ?.days.find((item) => item.date === day.iso);
      expect(capCell?.bookedHours).toBe(2);
      expect(capCell?.orders.map((order) => order.occupancyKind)).toEqual([
        'ONLINE_HOLD',
      ]);

      // Planner: same hold on the same bay and window.
      const planner = await request(app.getHttpServer())
        .get('/api/workshop/planner')
        .query({ from: day.at(0), to: day.at(23) })
        .set('Authorization', bearer)
        .expect(200);
      expect(planner.body.onlineRequests).toMatchObject([
        { bayId: bayTwoId, start: day.at(9), end: day.at(11) },
      ]);

      // Slot search (behind MCP list_workshop_slots): no proposal overlaps the hold on that bay.
      const slots = await request(app.getHttpServer())
        .get('/api/workshop/planner/slots')
        .query({
          durationMinutes: 60,
          fromDate: day.iso,
          bayId: bayTwoId,
          limit: 10,
        })
        .set('Authorization', bearer)
        .expect(200);
      const heldFrom = Date.parse(day.at(9));
      const heldTo = Date.parse(day.at(11));
      for (const slot of slots.body.slots as Array<{
        startAt: string;
        endAt: string;
      }>) {
        expect(
          Date.parse(slot.startAt) < heldTo &&
            Date.parse(slot.endAt) > heldFrom,
        ).toBe(false);
      }

      // Anti-criterion: creating on that bay and window fails, and capacity does not call it free.
      const customer = await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'Hold',
          last_name: 'Check',
          email: `hold-check-${Date.now()}@test.com`,
          address_street: 'Teststraße 1',
          address_zip: '1010',
          address_city: 'Wien',
          address_country: 'AT',
          type: 'PRIVATE',
        },
      });
      // A vehicle without an active order, so the hold conflict is the only possible 409.
      const freeVehicle = await prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          customer_id: customer.id,
          make: 'VW',
          model: 'Polo',
          year: 2022,
          plate: `W-H${Date.now() % 100000}`,
          vin: `VIN-CAP-HOLD-${Date.now()}`,
        },
      });
      const create = await request(app.getHttpServer())
        .post('/api/workshop/orders')
        .set('Authorization', bearer)
        .send({
          customerId: customer.id,
          vehicleId: freeVehicle.id,
          status: 'SCHEDULED',
          bayId: bayTwoId,
          scheduledStartAt: day.at(9),
          scheduledEndAt: day.at(10),
        })
        .expect(409);
      expect(create.body.code).toMatch(/^WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST/);
      const after = await getWeekAs(bearer, day.iso);
      const afterCell = after.bays
        .find((bay) => bay.name === 'Bay 2')
        ?.days.find((item) => item.date === day.iso);
      expect(afterCell?.bookedHours).toBeGreaterThan(0);
      expect(afterCell?.orders.map((order) => order.occupancyKind)).toContain(
        'ONLINE_HOLD',
      );
    });

    /** DEMO needs an active site, a site membership and a live landing-demo grant; created once (retry-safe). */
    async function createDemoBearer(): Promise<string> {
      if (demoBearer) {
        return demoBearer;
      }
      const systemPrisma = app.get(SystemPrismaService);
      const bearer = await createMemberBearer(
        basePrisma,
        app.get(AuthService),
        tenantResult,
        'DEMO',
      );
      const demoUser = await basePrisma.user.findFirstOrThrow({
        where: { email: `demo-${tenantId}@example.com` },
        select: { id: true },
      });
      await basePrisma.user.update({
        where: { id: demoUser.id },
        data: { active_site_id: siteId },
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: demoUser.id,
          site_id: siteId,
          is_active: true,
        },
      });
      const accessRequest = await systemPrisma.landingDemoAccessRequest.create({
        data: {
          email: `demo-${tenantId}@example.com`,
          name: 'Capacity Demo Viewer',
          betrieb: 'E2E',
          consent_recorded_at: new Date(),
        },
        select: { id: true },
      });
      demoAccessRequestId = accessRequest.id;
      await systemPrisma.landingDemoSignInGrant.create({
        data: {
          access_request_id: accessRequest.id,
          user_id: demoUser.id,
          expires_at: new Date(Date.now() + 60 * 60 * 1000),
        },
      });
      demoBearer = bearer;
      return bearer;
    }

    it('counts the hold for every role but shows the requester name only with online_booking.request.read', async () => {
      const day = futureHoldDay();
      await createHold({
        bayId: bayTwoId,
        start: day.at(13),
        end: day.at(14),
        expiresInMs: 60 * 60_000,
      });
      const demoBearer = await createDemoBearer();

      const holdOf = (week: Awaited<ReturnType<typeof getWeekAs>>) =>
        week.bays
          .find((bay) => bay.name === 'Bay 2')
          ?.days.find((item) => item.date === day.iso)
          ?.orders.find((order) => order.occupancyKind === 'ONLINE_HOLD');

      const demo = await getWeekAs(demoBearer, day.iso);
      expect(holdOf(demo)).toBeDefined();
      expect(holdOf(demo)?.customerName).toBeNull();
      expect(
        demo.bays
          .find((bay) => bay.name === 'Bay 2')
          ?.days.find((item) => item.date === day.iso)?.bookedHours,
      ).toBeGreaterThan(0);

      const owner = await getWeekAs(`Bearer ${authToken}`, day.iso);
      expect(holdOf(owner)?.customerName).toBe('Hold Kunde');
    });

    it('shows a held bay as booked, in the day totals, and drops it once the hold expires, is rejected or accepted', async () => {
      const held = await createHold({
        bayId: bayTwoId,
        start: '2026-10-15T06:00:00.000Z',
        end: '2026-10-15T08:00:00.000Z',
        expiresInMs: 60 * 60_000,
      });
      const before = await getWeek(`?weekStart=${WEEK_START}`);
      const heldCell = cell(before, 'Bay 2', '2026-10-15');
      const day = before.days.find((item) => item.date === '2026-10-15');

      expect(heldCell.bookedHours).toBe(2);
      expect(heldCell.orders).toMatchObject([
        { occupancyKind: 'ONLINE_HOLD', plannedLaborHours: 2 },
      ]);
      expect(day?.bookedHours).toBe(2);

      for (const status of ['REJECTED', 'ACCEPTED'] as const) {
        await prisma.workshopBookingRequest.update({
          where: { id: held.id },
          data: { status },
        });
        const after = await getWeek(`?weekStart=${WEEK_START}`);
        expect(cell(after, 'Bay 2', '2026-10-15').orders).toEqual([]);
      }

      await prisma.workshopBookingRequest.update({
        where: { id: held.id },
        data: {
          status: 'HELD',
          hold_expires_at: new Date(Date.now() - 60_000),
        },
      });
      const expired = await getWeek(`?weekStart=${WEEK_START}`);
      expect(cell(expired, 'Bay 2', '2026-10-15').bookedHours).toBe(0);
    });
  });

  it('leaves out other sites, other tenants and cancelled orders', async () => {
    const week = await getWeek(`?weekStart=${WEEK_START}`);
    const serialized = JSON.stringify(week);

    expect(serialized).not.toContain('Remote Bay');
    expect(serialized).not.toContain('Foreign Bay');
    expect(serialized).not.toContain('WO-CAP-SITE2');
    expect(serialized).not.toContain('WO-CAP-TENANT2');
    expect(serialized).not.toContain('WO-CAP-CANCEL');
  });

  describe('with a pinned clock', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it('carries an in-progress order planned before this week over to today', async () => {
      pinClock('2026-10-14T10:00:00.000Z'); // Wednesday
      const week = await getWeek();
      const serialized = JSON.stringify(week);

      const todayCell = cell(week, 'Bay 2', '2026-10-14');
      expect(
        todayCell.orders.find((order) => order.orderNumber === 'WO-CAP-CARRY'),
      ).toMatchObject({
        plannedLaborHours: 2.5,
        carriedOverFrom: '2026-10-09',
      });
      // WO-CAP-3 (10 h, planned Tuesday) is carried over as well.
      // Both overdue orders stand on the bay all day; their 12.5 h do not fit.
      expect(todayCell.bookedHours).toBe(9.5);
      expect(todayCell.freeHours).toBe(0);
      expect(todayCell.overloadHours).toBe(3);
      expect(todayCell.isOverbooked).toBe(true);
      expect(serialized).not.toContain('WO-CAP-SITE2');
      expect(serialized).not.toContain('WO-CAP-TENANT2');
      // Finished on its own day: not carried over.
      expect(todayCell.orders.map((order) => order.orderNumber)).not.toContain(
        'WO-CAP-5',
      );
    });

    it('carries an order over to a closed Sunday when that is today', async () => {
      pinClock('2026-10-18T10:00:00.000Z'); // Sunday is a grid column (AUT-1898)
      const week = await getWeek('?weekStart=2026-10-12');

      expect(week.today).toBe('2026-10-18');
      const sunday = cell(week, 'Bay 2', '2026-10-18');
      expect(
        sunday.orders.find((order) => order.orderNumber === 'WO-CAP-CARRY'),
      ).toMatchObject({
        plannedLaborHours: 2.5,
        carriedOverFrom: '2026-10-09',
      });
      expect(sunday.isOverbooked).toBe(true);
    });

    const OPEN_NUMBERS = [
      'WO-CAP-1',
      'WO-CAP-2',
      'WO-CAP-3',
      'WO-CAP-6',
      'WO-CAP-7',
      'WO-CAP-CARRY',
    ];
    const openNumbers = (week: CapacityWeek) =>
      week.openFromThisWeek?.orders.map((order) => order.orderNumber).sort();
    const monday = (week: CapacityWeek) =>
      week.days.find((day) => day.date === '2026-10-19');

    it('AUT-3826: on Friday the coming week lists the open cars without loading a day', async () => {
      pinClock('2026-10-16T10:00:00.000Z');
      const week = await getWeek('?weekStart=2026-10-19');

      expect(openNumbers(week)).toEqual(OPEN_NUMBERS);
      expect(week.openFromThisWeek).toMatchObject({
        totalHours: 24.4,
        countedOnDate: null,
      });
      expect(monday(week)?.bookedHours).toBe(0);
    });

    it.each([
      ['Saturday', '2026-10-17T10:00:00.000Z', OPEN_NUMBERS, 24.4],
      [
        'Sunday',
        '2026-10-18T10:00:00.000Z',
        [...OPEN_NUMBERS, 'WO-CAP-4'].sort(),
        25.9,
      ],
    ])(
      'AUT-3826: on %s the default week shows the open cars once and counts them on Monday',
      async (_day, now, numbers, hours) => {
        pinClock(now);
        const week = await getWeek();

        expect(week.weekStart).toBe('2026-10-19');
        expect(openNumbers(week)).toEqual(numbers);
        expect(week.openFromThisWeek).toMatchObject({
          totalHours: hours,
          countedOnDate: '2026-10-19',
        });
        expect(monday(week)?.bookedHours).toBe(hours);
        // Own line only: no bay cell carries them a second time.
        expect(week.bays.flatMap((bay) => bay.days[0].orders)).toEqual([]);
        expect(JSON.stringify(week)).not.toContain('WO-CAP-SITE2');
        expect(JSON.stringify(week)).not.toContain('WO-CAP-TENANT2');
      },
    );

    it('AUT-3826: on Monday the cars are back on today and the separate line is gone', async () => {
      pinClock('2026-10-19T06:00:00.000Z');
      const week = await getWeek();

      expect(week.openFromThisWeek).toBeNull();
      expect(monday(week)?.bookedHours).toBe(25.9);
    });

    it('AUT-1909: defaults to the Monday of the current week on a weekday', async () => {
      pinClock('2026-12-04T10:00:00.000Z'); // Friday
      const week = await getWeek();
      expect(week.today).toBe('2026-12-04');
      expect(week.weekStart).toBe('2026-11-30');
      expect(week.days.map((day) => day.date)).toContain('2026-12-04');
    });

    it('AUT-1909: defaults to the coming week on Sunday, in the site timezone', async () => {
      pinClock('2026-12-06T17:00:00.000Z'); // Sunday 18:00 Vienna
      const week = await getWeek();
      expect(week.today).toBe('2026-12-06');
      expect(week.weekStart).toBe('2026-12-07');
    });

    it('AUT-1909: defaults to the coming week on Saturday', async () => {
      pinClock('2026-12-05T10:00:00.000Z');
      const week = await getWeek();
      expect(week.weekStart).toBe('2026-12-07');
    });

    it('AUT-1909: an explicit weekStart on the weekend still shows its own week', async () => {
      pinClock('2026-12-06T17:00:00.000Z');
      const week = await getWeek('?weekStart=2026-12-06');
      expect(week.weekStart).toBe('2026-11-30');
    });
  });

  describe('AUT-3827: finished orders stay booked', () => {
    // Mon 2026-11-02 to Sun 2026-11-08 (CET); "today" is pinned to Wednesday.
    const MONDAY = '2026-11-02';
    const TODAY = '2026-11-04';

    const pinDay = (day: string) => pinClock(`${day}T10:00:00.000Z`);

    beforeEach(() => pinDay(TODAY));
    afterEach(() => jest.useRealTimers());

    function dayFigures(week: CapacityWeek, date: string) {
      const day = week.days.find((item) => item.date === date);
      return {
        bookedHours: day?.bookedHours,
        freeHours: day?.freeHours,
        weekFree: week.totals.freeHours,
      };
    }

    function numbersOn(week: CapacityWeek, date: string): string[] {
      return [...week.bays.flatMap((bay) => bay.days), ...week.unassigned]
        .filter((item) => item.date === date)
        .flatMap((item) => item.orders.map((order) => order.orderNumber));
    }

    async function completeViaTask(orderId: string) {
      const task = await prisma.workshopTask.findFirstOrThrow({
        where: { tenant_id: tenantId, workshop_order_id: orderId },
      });
      await request(app.getHttpServer())
        .patch(`/api/workshop/orders/${orderId}/tasks/${task.id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ status: 'DONE' })
        .expect(200);
      const order = await prisma.workshopOrder.findFirstOrThrow({
        where: { tenant_id: tenantId, id: orderId },
      });
      expect(order.status).toBe(WorkshopOrderStatus.COMPLETED);
    }

    it.each([
      {
        label: 'of today',
        orderNumber: 'WO-FIN-TODAY',
        scheduledStartAt: `${TODAY}T07:00:00.000Z`,
        plannedDay: TODAY,
      },
      {
        label: 'overdue since Monday',
        orderNumber: 'WO-FIN-LATE',
        scheduledStartAt: `${MONDAY}T07:00:00.000Z`,
        plannedDay: MONDAY,
      },
      {
        label: 'without a planned time',
        orderNumber: 'WO-FIN-WALKIN',
        scheduledStartAt: null,
        plannedDay: TODAY,
      },
    ])(
      'completing an order $label frees no hours and keeps them on the past day',
      async ({ orderNumber, scheduledStartAt, plannedDay }) => {
        const order = await createOrder({
          orderNumber,
          bayId: bayOneId,
          status: WorkshopOrderStatus.IN_PROGRESS,
          scheduledStartAt,
          laborHours: ['4'],
        });
        const before = await getWeek(`?weekStart=${MONDAY}`);
        expect(numbersOn(before, TODAY)).toContain(orderNumber);

        await completeViaTask(order.id);

        const after = await getWeek(`?weekStart=${MONDAY}`);
        expect(numbersOn(after, TODAY)).toContain(orderNumber);
        expect(dayFigures(after, TODAY)).toEqual(dayFigures(before, TODAY));

        pinDay('2026-11-05');
        const nextDay = await getWeek(`?weekStart=${MONDAY}`);
        expect(numbersOn(nextDay, plannedDay)).toContain(orderNumber);
      },
    );

    it('shows invoiced hours on past days, without cancelled, other-site orders', async () => {
      await createOrder({
        orderNumber: 'WO-FIN-INVOICED',
        bayId: bayTwoId,
        status: WorkshopOrderStatus.INVOICED,
        scheduledStartAt: `${MONDAY}T07:00:00.000Z`,
        laborHours: ['3'],
      });
      await createOrder({
        orderNumber: 'WO-FIN-CANCELLED',
        bayId: bayTwoId,
        status: WorkshopOrderStatus.CANCELLED,
        scheduledStartAt: `${MONDAY}T08:00:00.000Z`,
        laborHours: ['2'],
      });
      await prisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: secondSiteId,
          order_number: 'WO-FIN-SITE2',
          status: WorkshopOrderStatus.COMPLETED,
          vehicle_id: vehicleId,
          scheduled_start_at: new Date(`${MONDAY}T07:00:00.000Z`),
        },
      });

      const week = await getWeek(`?weekStart=${MONDAY}`);

      expect(cell(week, 'Bay 2', MONDAY).bookedHours).toBe(3);
      expect(JSON.stringify(week)).not.toContain('WO-FIN-CANCELLED');
      expect(JSON.stringify(week)).not.toContain('WO-FIN-SITE2');
    });
  });

  it('rejects a malformed or impossible weekStart', async () => {
    await request(app.getHttpServer())
      .get('/api/workshop/capacity?weekStart=12-10-2026')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(400);

    const impossible = await request(app.getHttpServer())
      .get('/api/workshop/capacity?weekStart=2026-02-30')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(400);
    expect(impossible.body.message).toMatch(/real calendar date/);
  });

  it.each(['9999-12-31', '1900-01-01'])(
    'AUT-1914: weekStart %s is outside the allowed range and gives 400 with a code',
    async (weekStart) => {
      const res = await request(app.getHttpServer())
        .get(`/api/workshop/capacity?weekStart=${weekStart}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(400);
      expect(res.body.code).toBe('WORKSHOP_DATE_OUT_OF_RANGE');
    },
  );

  describe('siteId view filter (AUT-1910)', () => {
    async function activeSiteOf(): Promise<string | null> {
      const user = await basePrisma.user.findFirstOrThrow({
        where: { firebaseUid: tenantResult.firebaseUid },
        select: { active_site_id: true },
      });
      return user.active_site_id;
    }

    it('returns 403 for a site the user is not a member of and leaves the active site alone', async () => {
      const before = await activeSiteOf();
      await request(app.getHttpServer())
        .get(
          `/api/workshop/capacity?weekStart=${WEEK_START}&siteId=${secondSiteId}`,
        )
        .set('Authorization', `Bearer ${authToken}`)
        .expect(403);
      expect(await activeSiteOf()).toBe(before);
    });

    it('returns 403 for a foreign tenant site', async () => {
      await request(app.getHttpServer())
        .get(`/api/workshop/capacity?siteId=${otherTenantSiteId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(403);
    });

    it('rejects a malformed siteId with 400', async () => {
      await request(app.getHttpServer())
        .get('/api/workshop/capacity?siteId=not-a-uuid')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(400);
    });

    it('shows the requested member site without changing the stored active site', async () => {
      // The token's own user: other roles may exist in this tenant (DEMO user of the hold tests).
      const member = await prisma.tenantMember.findFirstOrThrow({
        where: {
          tenant_id: tenantId,
          user: { firebaseUid: tenantResult.firebaseUid },
        },
        select: { user_id: true },
      });
      const membership = await prisma.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: member.user_id,
          site_id: secondSiteId,
          is_active: true,
        },
      });
      const before = await activeSiteOf();

      const week = await getWeek(
        `?weekStart=${WEEK_START}&siteId=${secondSiteId}`,
      );

      expect(week.bays.map((bay) => bay.name)).toEqual(['Remote Bay']);
      expect(
        cell(week, 'Remote Bay', WEEK_START).orders.map((o) => o.orderNumber),
      ).toEqual(['WO-CAP-SITE2']);
      expect(await activeSiteOf()).toBe(before);

      const own = await getWeek(`?weekStart=${WEEK_START}`);
      expect(own.bays.map((bay) => bay.name)).not.toContain('Remote Bay');
      await prisma.siteMembership.delete({ where: { id: membership.id } });
    });
  });

  it('requires an authenticated session', async () => {
    await request(app.getHttpServer())
      .get('/api/workshop/capacity')
      .expect(401);
  });
});
