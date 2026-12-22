import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import {
  EmployeeRole,
  WorkshopLineItemType,
  WorkshopOrderStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  addIsoDays,
  formatLocalDate,
  upcomingIsoMonday,
} from '../src/workshop/workshop-planner.time.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestEmployee,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type BoardOrder = {
  orderNumber: string;
  plannedLaborHours: number;
  plannedLaborHoursOnDay: number;
  mechanicHoursOnDay: Array<{ mechanicId: string | null; hours: number }>;
};
type Week = {
  mechanics: Array<{
    name: string;
    days: Array<{ date: string; bookedHours: number }>;
  }>;
  days: Array<{ date: string; bookedHours: number }>;
};
type Planner = {
  bookings: Array<{
    mechanicShares?: Array<{ mechanicName: string; share: number }>;
  }>;
};

/** AUT-3748: hours belong to the task's mechanic, the board counts only open tasks. */
describe('Workshop mechanic load (e2e, AUT-3748)', () => {
  // A Monday one week ahead, derived from the clock: the board day is never carried over.
  const day = addIsoDays(
    upcomingIsoMonday(formatLocalDate(new Date(), 'Europe/Vienna')),
    7,
  );
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenantId: string;
  let token: string;
  let openTaskId: string;
  let florianId: string;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'workshop-mechanic-load');
    tenantId = tenant.tenantId;
    token = createTestAuthToken(app.get(AuthService), tenant);
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);

    const [lukas, florian] = [
      await seedTestEmployee(prisma, {
        tenantId,
        name: 'Lukas Hofer',
        role: EmployeeRole.MECHANIC,
      }),
      await seedTestEmployee(prisma, {
        tenantId,
        name: 'Florian Brandl',
        role: EmployeeRole.MECHANIC,
      }),
    ];
    florianId = florian.id;
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'VW',
        model: 'Golf',
        year: 2021,
        plate: 'W-LOAD-1',
        vin: `VIN-LOAD-${Date.now()}`,
      },
    });
    const bay = await prisma.bay.create({
      data: {
        tenant_id: tenantId,
        name: 'Bay 1',
        site_id: siteId,
        is_active: true,
        sort_order: 1,
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        order_number: 'WO-LOAD-1',
        status: WorkshopOrderStatus.SCHEDULED,
        vehicle_id: vehicle.id,
        bay_id: bay.id,
        mechanic_id: lukas.id,
        odometer: 1000,
        fuel_level: 50,
        scheduled_start_at: new Date(`${day}T07:00:00.000Z`),
        scheduled_end_at: new Date(`${day}T12:00:00.000Z`),
      },
    });
    const task = (
      title: string,
      hours: string,
      status: WorkshopTaskStatus,
      mechanic: string | null,
    ) =>
      prisma.workshopTask.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: order.id,
          title,
          status,
          mechanic_id: mechanic,
          line_items: {
            create: [
              {
                type: WorkshopLineItemType.LABOR,
                item_no: `LAB-${title}`,
                description: title,
                quantity: hours,
                unit_price: '120.00',
              },
            ],
          },
        },
      });
    openTaskId = (
      await task('Brakes', '3', WorkshopTaskStatus.NOT_STARTED, null)
    ).id;
    await task('Oil', '2', WorkshopTaskStatus.DONE, null);
    await task('Clutch', '4', WorkshopTaskStatus.NOT_STARTED, florian.id);
  });

  afterAll(async () => {
    if (tenantId) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  const get = async <T>(path: string): Promise<T> =>
    (
      await request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body as T;

  const boardOrder = async () => {
    const board = await get<{ data: BoardOrder[] }>(
      `/api/workshop/board/active?date=${day}`,
    );
    return board.data[0];
  };

  const booked = (week: Week, name: string) =>
    week.mechanics
      .find((mechanic) => mechanic.name === name)
      ?.days.find((entry) => entry.date === day)?.bookedHours;

  const week = () => get<Week>(`/api/workshop/capacity?weekStart=${day}`);

  it('WHEN a task belongs to another mechanic THEN the board gives them its hours', async () => {
    const order = await boardOrder();
    // Null: the order's mechanic (Lukas).
    expect(order.mechanicHoursOnDay).toHaveLength(2);
    expect(order.mechanicHoursOnDay).toEqual(
      expect.arrayContaining([
        { mechanicId: null, hours: 3 },
        { mechanicId: florianId, hours: 4 },
      ]),
    );
  });

  it('WHEN a task is already done THEN the board leaves it out but keeps the card target', async () => {
    const order = await boardOrder();
    expect(order.plannedLaborHoursOnDay).toBe(7);
    expect(order.plannedLaborHours).toBe(9);
  });

  it('WHEN capacity shows mechanics THEN each gets the full hours of their tasks', async () => {
    const result = await week();
    expect(booked(result, 'Lukas Hofer')).toBe(5);
    expect(booked(result, 'Florian Brandl')).toBe(4);
  });

  it('WHEN capacity shows the day total THEN the split order counts once', async () => {
    const result = await week();
    expect(result.days.find((entry) => entry.date === day)?.bookedHours).toBe(
      9,
    );
  });

  it('WHEN the planner loads THEN it assigns the hours like capacity does', async () => {
    const planner = await get<Planner>(
      `/api/workshop/planner?from=${day}T00:00:00.000Z&to=${addIsoDays(day, 1)}T00:00:00.000Z`,
    );
    const shares = Object.fromEntries(
      (planner.bookings[0].mechanicShares ?? []).map((entry) => [
        entry.mechanicName,
        Math.round(entry.share * 9),
      ]),
    );
    expect(shares).toEqual({ 'Lukas Hofer': 5, 'Florian Brandl': 4 });
  });

  it('WHEN a task is set to done THEN the board number drops and capacity stays full', async () => {
    await prisma.workshopTask.update({
      where: { id: openTaskId },
      data: { status: WorkshopTaskStatus.DONE },
    });

    const order = await boardOrder();
    expect(order.plannedLaborHoursOnDay).toBe(4);
    expect(order.mechanicHoursOnDay.map((share) => share.hours)).toEqual([4]);
    expect(booked(await week(), 'Lukas Hofer')).toBe(5);
  });
});
