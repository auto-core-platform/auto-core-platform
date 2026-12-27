import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { GlobalExceptionFilter } from '../src/common/filters/global-exception.filter.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  deleteAuditLogsForTest,
  seedTestTenantMember,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** 08:00 UTC on a weekday at least `days` ahead, so the slot is inside opening hours in Vienna. */
function weekdayMorning(days: number): Date {
  const date = new Date(Date.now() + days * DAY);
  date.setUTCHours(8, 0, 0, 0);
  while (date.getUTCDay() === 0 || date.getUTCDay() === 6) {
    date.setTime(date.getTime() + DAY);
  }
  return date;
}

describe('Customer takes the car along while the order stays open (AUT-4621 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let siteId: string;
  let testTenant: TestTenantResult;
  let token: string;
  let customerId: string;

  const api = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${token}` });

  const mechanicUserIds: string[] = [];

  async function setRole(role: 'ADMIN' | 'SALES' | 'TECH') {
    await prisma.tenantMember.updateMany({
      where: { tenant_id: tenantId },
      data: { role },
    });
  }

  async function createBay() {
    const bay = await prisma.bay.create({
      data: { tenant_id: tenantId, site_id: siteId, name: `B-${randomUUID()}` },
    });
    return bay.id;
  }

  async function createOrder() {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        vin: `VIN-CA-${randomUUID()}`,
        customer_id: customerId,
      },
    });
    const created = await api()
      .post('/api/workshop/orders')
      .set(auth())
      .send({
        customerId,
        vehicleId: vehicle.id,
        odometer: 1000,
        fuelLevel: 50,
      })
      .expect(201);
    return created.body.id as string;
  }

  /** An order in work that holds a bay from now until after `slotStart`, a time on the next open weekday. */
  async function runningOrder() {
    const orderId = await createOrder();
    const bayId = await createBay();
    const start = new Date(Date.now() - HOUR);
    const slotStart = weekdayMorning(1);
    const end = new Date(slotStart.getTime() + 2 * HOUR);
    await prisma.workshopOrder.update({
      where: { id: orderId },
      data: {
        status: 'IN_PROGRESS',
        bay_id: bayId,
        scheduled_start_at: start,
        scheduled_end_at: end,
      },
    });
    return { orderId, bayId, start, slotStart, end };
  }

  const takeBody = {
    reason: 'PART_MISSING',
    odometer: 1010,
    takenBy: 'Max Muster',
    drivable: true,
  };

  const take = (orderId: string, body: object = takeBody) =>
    api()
      .post(`/api/workshop/orders/${orderId}/car-away`)
      .set(auth())
      .send(body);

  const state = (orderId: string) =>
    api().get(`/api/workshop/orders/${orderId}/car-away`).set(auth());

  async function addLabor(orderId: string, description: string) {
    const task = await api()
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set(auth())
      .send({ title: description })
      .expect(201);
    const saved = await api()
      .patch(`/api/workshop/orders/${orderId}/tasks/${task.body.id}/line-items`)
      .set(auth())
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'LABOR',
            itemNo: 'LAB-1',
            description,
            qty: 1,
            unitPrice: 100,
          },
        ],
      });
    expect(saved.body.details ?? saved.status).toBe(200);
    // A new task that has not started derives INTAKE; these orders are in work.
    await prisma.workshopOrder.update({
      where: { id: orderId },
      data: { status: 'IN_PROGRESS' },
    });
    return task.body.id as string;
  }

  const finishTask = (orderId: string, taskId: string) =>
    api()
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set(auth())
      .send({ status: 'DONE' });

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    app.useGlobalFilters(new GlobalExceptionFilter());
    await app.init();
    basePrisma = app.get(PrismaService);
    testTenant = await createTestTenant(basePrisma);
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    token = createTestAuthToken(app.get(AuthService), testTenant);
    const site = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    siteId = site.id;
    // The tests book slots from "now", which must not depend on the weekday CI runs on.
    const settings = await api()
      .get('/api/workshop/settings')
      .set(auth())
      .expect(200);
    const openingHours = (settings.body.openingHours as object[]).map(
      (day) => ({ ...day, isClosed: false }),
    );
    await api()
      .put('/api/workshop/settings')
      .set(auth())
      .send({ ...settings.body, openingHours })
      .expect(200);
    const customer = await prisma.customer.create({
      data: {
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
        tenant_id: tenantId,
        first_name: 'Max',
        last_name: 'Muster',
        type: 'PRIVATE',
      },
    });
    customerId = customer.id;
  });

  afterEach(async () => {
    await setRole('ADMIN');
  });

  afterAll(async () => {
    await deleteAuditLogsForTest(prisma);
    await prisma.invoice.deleteMany();
    await prisma.laborEntry.deleteMany();
    await prisma.attendanceEvent.deleteMany();
    await prisma.workshopTask.deleteMany();
    await prisma.workshopOrder.deleteMany();
    await prisma.employee.deleteMany();
    await prisma.vehicle.deleteMany();
    await prisma.customer.deleteMany();
    await prisma.bay.deleteMany();
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await basePrisma.user.deleteMany({
      where: { id: { in: mechanicUserIds } },
    });
    await teardownTestApp(app, basePrisma);
  });

  it('frees the bay at once for another order and takes the car off the board', async () => {
    const { orderId, bayId, slotStart, end } = await runningOrder();
    const other = await createOrder();
    const slot = {
      bayId,
      scheduledStartAt: slotStart.toISOString(),
      scheduledEndAt: end.toISOString(),
    };
    await api()
      .patch(`/api/workshop/orders/${other}`)
      .set(auth())
      .send(slot)
      .expect(409);

    await take(orderId).expect(200);

    await api()
      .patch(`/api/workshop/orders/${other}`)
      .set(auth())
      .send(slot)
      .expect(200);
    const board = await api()
      .get('/api/workshop/board/active')
      .set(auth())
      .expect(200);
    expect(JSON.stringify(board.body)).not.toContain(orderId);
    const detail = await api()
      .get(`/api/workshop/orders/${orderId}`)
      .set(auth())
      .expect(200);
    expect(detail.body.status).toBe('IN_PROGRESS');
    expect(detail.body.car_with_customer_since).toEqual(expect.any(String));
    expect(detail.body.has_car_visits).toBe(true);
  });

  it('plans the second visit and shows it in the planner', async () => {
    const { orderId, bayId } = await runningOrder();
    await take(orderId).expect(200);
    expect((await state(orderId).expect(200)).body.callCustomer).toBe(true);

    const start = weekdayMorning(17);
    const end = new Date(start.getTime() + 2 * HOUR);
    await api()
      .patch(`/api/workshop/orders/${orderId}`)
      .set(auth())
      .send({
        bayId,
        scheduledStartAt: start.toISOString(),
        scheduledEndAt: end.toISOString(),
      })
      .expect(200);

    const planner = await api()
      .get('/api/workshop/planner')
      .query({
        from: new Date(start.getTime() - HOUR).toISOString(),
        to: new Date(end.getTime() + HOUR).toISOString(),
      })
      .set(auth())
      .expect(200);
    const booking = planner.body.bookings.find(
      (row: { orderId: string }) => row.orderId === orderId,
    );
    expect(booking).toMatchObject({ bayId, carWithCustomer: true });
    expect((await state(orderId).expect(200)).body.callCustomer).toBe(false);
  });

  it('asks for a reason when the second arrival has a lower mileage', async () => {
    const { orderId } = await runningOrder();
    await take(orderId).expect(200);
    const arrival = (body: object) =>
      api()
        .post(`/api/workshop/orders/${orderId}/car-away/arrival`)
        .set(auth())
        .send(body);
    const refused = await arrival({ odometer: 900 }).expect(422);
    expect(refused.body.code).toBe('WORKSHOP_CAR_ARRIVAL_ODOMETER_LOWER');

    const back = await arrival({
      odometer: 900,
      odometerLowerReason: 'Instrument cluster replaced',
      newDamageNote: 'Scratch left door',
    }).expect(200);
    expect(back.body.carWithCustomerSince).toBeNull();
    expect(back.body.visits).toEqual([
      expect.objectContaining({
        leftOdometer: 1010,
        returnedOdometer: 900,
        newDamageNote: 'Scratch left door',
      }),
    ]);
  });

  it('bills the work of both visits on one invoice and refuses completion while the car is away', async () => {
    const { orderId } = await runningOrder();
    const firstTask = await addLabor(orderId, 'Work of the first visit');
    await take(orderId).expect(200);
    const refused = await finishTask(orderId, firstTask).expect(409);
    expect(refused.body.code).toBe('WORKSHOP_CAR_WITH_CUSTOMER');
    await api()
      .post(`/api/workshop/orders/${orderId}/car-away/arrival`)
      .set(auth())
      .send({ odometer: 1100 })
      .expect(200);
    const secondTask = await addLabor(orderId, 'Work of the second visit');
    await finishTask(orderId, firstTask).expect(200);
    await finishTask(orderId, secondTask).expect(200);

    const draft = await api()
      .post('/api/invoices/drafts')
      .set(auth())
      .send({ workshopOrderId: orderId })
      .expect(201);
    expect(
      draft.body.items.map((item: { description: string }) => item.description),
    ).toEqual(
      expect.arrayContaining([
        'Work of the first visit',
        'Work of the second visit',
      ]),
    );
  });

  it('lets only one of completion and taking the car along succeed', async () => {
    const { orderId } = await runningOrder();
    const taskId = await addLabor(orderId, 'Racing work');

    const [completion, departure] = await Promise.all([
      finishTask(orderId, taskId),
      take(orderId),
    ]);

    const succeeded = [completion, departure].filter((res) => res.status < 300);
    expect(succeeded).toHaveLength(1);
    const order = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId },
    });
    expect(
      order.status === 'COMPLETED' && order.car_with_customer_since !== null,
    ).toBe(false);
  });

  it('refuses while a time entry runs', async () => {
    const { orderId } = await runningOrder();
    const taskId = await addLabor(orderId, 'Clocked work');
    const employee = await prisma.employee.create({
      data: { tenant_id: tenantId, name: 'Mech Anic', role: 'MECHANIC' },
    });
    const entry = await prisma.laborEntry.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: taskId,
        employee_id: employee.id,
        started_at: new Date(),
      },
    });
    const refused = await take(orderId).expect(409);
    expect(refused.body.code).toBe('WORKSHOP_CAR_AWAY_TIME_RUNNING');
    expect((await state(orderId).expect(200)).body.visits).toEqual([]);
    await prisma.laborEntry.update({
      where: { id: entry.id },
      data: { ended_at: new Date() },
    });
    await take(orderId).expect(200);
  });

  /** A running order whose labour task belongs to a TECH user with their own mechanic profile. */
  async function mechanicWithTask() {
    const { orderId } = await runningOrder();
    const taskId = await addLabor(orderId, 'Own mechanic');
    const firebaseUid = `e2e-aut4621-${randomUUID()}`;
    const user = await basePrisma.user.create({
      data: { firebaseUid, email: `${firebaseUid}@workshop.local` },
    });
    mechanicUserIds.push(user.id);
    await seedTestTenantMember(basePrisma, {
      tenantId,
      userId: user.id,
      role: 'TECH',
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenantId,
        user_id: user.id,
        site_id: siteId,
        is_active: true,
      },
    });
    await basePrisma.user.update({
      where: { id: user.id },
      data: { active_site_id: siteId },
    });
    const mechanicToken = app.get(AuthService).createTestToken({
      sub: firebaseUid,
      email: user.email,
      tenantId,
      role: 'TECH',
    });
    const employee = await prisma.employee.create({
      data: {
        tenant_id: tenantId,
        name: 'Mech Start',
        role: 'MECHANIC',
        user_id: user.id,
      },
    });
    await prisma.workshopTask.update({
      where: { id: taskId },
      data: { mechanic_id: employee.id },
    });
    const asMechanic = { Authorization: `Bearer ${mechanicToken}` };
    const start = () =>
      api()
        .post(`/api/mechanic/tasks/${taskId}/start`)
        .set(asMechanic)
        .send({ clockIn: true });
    const queue = () => api().get('/api/mechanic/queue').set(asMechanic);
    return { orderId, taskId, start, queue };
  }

  it('refuses work time and hides the task once the car has left', async () => {
    const { orderId, taskId, start, queue } = await mechanicWithTask();
    expect(JSON.stringify((await queue().expect(200)).body)).toContain(taskId);
    await take(orderId).expect(200);

    const refused = await start().expect(409);
    expect(refused.body.code).toBe('WORKSHOP_CAR_WITH_CUSTOMER');
    expect(JSON.stringify((await queue().expect(200)).body)).not.toContain(
      taskId,
    );
    expect(
      await prisma.laborEntry.count({ where: { workshop_task_id: taskId } }),
    ).toBe(0);
  });

  it('lets only one of starting work and taking the car along succeed', async () => {
    const { orderId, start } = await mechanicWithTask();

    const [started, taken] = await Promise.all([start(), take(orderId)]);

    expect([started.status < 300, taken.status < 300].sort()).toEqual([
      false,
      true,
    ]);
  });

  it('undoes the departure and takes the bay again only when it is free', async () => {
    const free = await runningOrder();
    await take(free.orderId).expect(200);
    const undone = await api()
      .delete(`/api/workshop/orders/${free.orderId}/car-away`)
      .set(auth())
      .expect(200);
    expect(undone.body.bayRestored).toBe(true);
    const restored = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: free.orderId },
    });
    expect(restored.bay_id).toBe(free.bayId);
    expect(restored.car_with_customer_since).toBeNull();
    expect(restored.has_car_visits).toBe(false);

    const taken = await runningOrder();
    await take(taken.orderId).expect(200);
    const other = await createOrder();
    await api()
      .patch(`/api/workshop/orders/${other}`)
      .set(auth())
      .send({
        bayId: taken.bayId,
        scheduledStartAt: taken.slotStart.toISOString(),
        scheduledEndAt: taken.end.toISOString(),
      })
      .expect(200);
    const blocked = await api()
      .delete(`/api/workshop/orders/${taken.orderId}/car-away`)
      .set(auth())
      .expect(200);
    expect(blocked.body.bayRestored).toBe(false);
  });

  it('allows a car that must not be driven only with the workshop manager', async () => {
    const { orderId } = await runningOrder();
    const unsafe = {
      ...takeBody,
      drivable: false,
      managerReason: 'Tow truck booked',
    };
    await take(orderId, { ...takeBody, drivable: false }).expect(400);
    await setRole('TECH');
    await take(orderId).expect(403);
    await state(orderId).expect(403);
    await api()
      .post(`/api/workshop/orders/${orderId}/car-away/arrival`)
      .set(auth())
      .send({ odometer: 1100 })
      .expect(403);
    await api()
      .delete(`/api/workshop/orders/${orderId}/car-away`)
      .set(auth())
      .expect(403);
    await setRole('SALES');
    const refused = await take(orderId, unsafe).expect(403);
    expect(refused.body.code).toBe('WORKSHOP_CAR_AWAY_MANAGER_REQUIRED');
    const user = await basePrisma.user.findUniqueOrThrow({
      where: { firebaseUid: testTenant.firebaseUid },
    });
    await prisma.employee.create({
      data: {
        tenant_id: tenantId,
        user_id: user.id,
        name: 'Work Shop Lead',
        role: 'WORKSHOP_MANAGER',
      },
    });
    await take(orderId, unsafe).expect(200);
  });

  it('leaves an order without the action as before', async () => {
    const { orderId, bayId, start } = await runningOrder();
    await api()
      .patch(`/api/workshop/orders/${orderId}`)
      .set(auth())
      .send({
        bayId,
        scheduledStartAt: new Date(start.getTime() + DAY).toISOString(),
        scheduledEndAt: new Date(start.getTime() + 2 * DAY).toISOString(),
      })
      .expect(400)
      .expect((res) =>
        expect(res.body.code).toBe('WORKSHOP_SCHEDULE_IN_PROGRESS_LOCKED'),
      );
    await api()
      .post(`/api/workshop/orders/${orderId}/car-away/arrival`)
      .set(auth())
      .send({ odometer: 1100 })
      .expect(409);
    const current = await state(orderId).expect(200);
    expect(current.body).toMatchObject({
      carWithCustomerSince: null,
      callCustomer: false,
      visits: [],
    });
  });
});
