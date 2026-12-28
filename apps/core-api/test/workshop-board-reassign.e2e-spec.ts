import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { formatLocalDate } from '../src/workshop/workshop-planner.time.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const DAY_MS = 86_400_000;

/** AUT-3753: bulk handover of an absent mechanic's orders. All dates derive from "now". */
describe('Workshop Board Reassign (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let siteId: string;
  let otherSiteId: string;
  let customerId: string;
  let vehicleId: string;
  let sickId: string;
  let presentId: string;
  let onLeaveId: string;
  let grazId: string;
  let authToken: string;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let orderCounter = 0;

  const today = new Date(
    `${formatLocalDate(new Date(), 'Europe/Vienna')}T00:00:00.000Z`,
  );
  const inDays = (days: number) => new Date(today.getTime() + days * DAY_MS);

  const employee = async (name: string, worksAt?: string) => {
    const created = await prisma.employee.create({
      data: { tenant_id: tenantId, name, role: 'MECHANIC', is_active: true },
    });
    if (worksAt) {
      await prisma.employeeWorkSchedule.create({
        data: {
          tenant_id: tenantId,
          employee_id: created.id,
          site_id: worksAt,
          effective_from: new Date(0),
        },
      });
    }
    return created.id;
  };

  const bookLeave = (
    employeeId: string,
    from: number,
    to: number,
    dayPart: 'FULL' | 'MORNING' = 'FULL',
  ) =>
    prisma.leaveRequest.create({
      data: {
        tenant_id: tenantId,
        employee_id: employeeId,
        start_on: inDays(from),
        end_on: inDays(to),
        status: 'BOOKED',
        leave_type: 'SICK',
        day_part: dayPart,
        minutes_charged: 0,
      },
    });

  const createOrder = async (
    data: { startsInDays?: number; site?: string; mechanic?: string } = {},
  ) => {
    orderCounter += 1;
    const start =
      data.startsInDays === undefined
        ? null
        : new Date(inDays(data.startsInDays).getTime() + 9 * 3_600_000);
    return prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        order_number: `WO-RE-${Date.now()}-${orderCounter}`,
        customer_id: customerId,
        vehicle_id: vehicleId,
        site_id: data.site ?? siteId,
        odometer: 1000,
        fuel_level: 50,
        status: start ? 'SCHEDULED' : 'INTAKE',
        scheduled_start_at: start,
        scheduled_end_at: start ? new Date(start.getTime() + 3_600_000) : null,
        mechanic_id: data.mechanic ?? sickId,
      },
    });
  };

  const mechanicOf = async (orderId: string) =>
    (
      await prisma.workshopOrder.findFirstOrThrow({
        where: { id: orderId, tenant_id: tenantId },
      })
    ).mechanic_id;

  beforeAll(async () => {
    // The real filter: it forwards only the body fields the catalog lists for a code.
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    const basePrisma = app.get<PrismaService>(PrismaService);
    tenant = await createTestTenant(basePrisma, 'board-reassign');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authToken = `Bearer ${createTestAuthToken(app.get<AuthService>(AuthService), tenant)}`;
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const main = await prisma.site.findFirstOrThrow({
      where: { id: siteId, tenant_id: tenantId },
      select: { legal_entity_id: true },
    });
    otherSiteId = (
      await prisma.site.create({
        data: {
          tenant_id: tenantId,
          legal_entity_id: main.legal_entity_id,
          code: 'GRZ',
          name: 'Graz',
          is_active: true,
        },
      })
    ).id;
    customerId = (
      await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'Re',
          last_name: 'Assign',
          type: 'PRIVATE',
        },
      })
    ).id;
    vehicleId = (
      await prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          make: 'Audi',
          model: 'A4',
          year: 2020,
          vin: `VIN-RE-${Date.now()}`,
          customer_id: customerId,
        },
      })
    ).id;
    sickId = await employee('Sick Mechanic', siteId);
    presentId = await employee('Present Mechanic', siteId);
    onLeaveId = await employee('Leave Mechanic', siteId);
    grazId = await employee('Graz Mechanic', otherSiteId);
    await bookLeave(sickId, 0, 2);
    await bookLeave(onLeaveId, 0, 0);
    await prisma.attendanceEvent.create({
      data: {
        tenant_id: tenantId,
        employee_id: presentId,
        type: 'CLOCK_IN',
        occurred_at: new Date(),
      },
    });
  });

  afterAll(async () => {
    if (tenantId) {
      await cleanupTestTenantGraph(
        app.get<PrismaService>(PrismaService),
        tenantId,
      );
    }
    await teardownTestApp(app, prisma);
  });

  const preview = (mechanicId: string, token = authToken) =>
    request(app.getHttpServer())
      .get(`/api/workshop/board/reassign?mechanicId=${mechanicId}`)
      .set('Authorization', token);

  const reassign = (moves: Record<string, unknown>[], token = authToken) =>
    request(app.getHttpServer())
      .post('/api/workshop/board/reassign')
      .set('Authorization', token)
      .send({ moves });

  const move = (orderId: string, from = sickId, to = presentId) => ({
    orderId,
    expectedMechanicId: from,
    mechanicId: to,
  });

  it('lists only orders in the absence period and proposes present mechanics of the site', async () => {
    const open = await createOrder();
    const during = await createOrder({ startsInDays: 1 });
    const after = await createOrder({ startsInDays: 5 });
    const graz = await createOrder({ site: otherSiteId });

    const { body } = await preview(sickId).expect(200);

    const listed = body.orders.map(
      (order: { orderId: string }) => order.orderId,
    );
    expect(listed).toEqual(expect.arrayContaining([open.id, during.id]));
    expect(listed).not.toContain(after.id);
    expect(listed).not.toContain(graz.id);
    expect(body.candidates.map((c: { id: string }) => c.id)).not.toContain(
      grazId,
    );
    expect(body.candidates.map((c: { id: string }) => c.id)).not.toContain(
      sickId,
    );
    for (const order of body.orders) {
      expect(order.suggestedMechanicId).toBe(presentId);
    }
  });

  it('saves all moves together and one request reverses all of them', async () => {
    const orders = [
      await createOrder(),
      await createOrder(),
      await createOrder(),
    ];

    await reassign(orders.map((o) => move(o.id))).expect(201, { moved: 3 });
    for (const order of orders)
      expect(await mechanicOf(order.id)).toBe(presentId);

    await reassign(orders.map((o) => move(o.id, presentId, sickId))).expect(
      201,
    );
    for (const order of orders) expect(await mechanicOf(order.id)).toBe(sickId);
  });

  it('saves nothing and names the failing order when one row changed meanwhile', async () => {
    const first = await createOrder();
    const second = await createOrder({ mechanic: onLeaveId });

    const { body } = await reassign([move(first.id), move(second.id)]).expect(
      409,
    );

    expect(body).toMatchObject({
      code: 'WORKSHOP_BOARD_ASSIGNMENT_CHANGED',
      orderId: second.id,
      orderNumber: second.order_number,
    });
    expect(await mechanicOf(first.id)).toBe(sickId);
  });

  it('does not move an order of another site', async () => {
    const graz = await createOrder({ site: otherSiteId });
    const { body } = await reassign([move(graz.id)]).expect(404);
    expect(body).toMatchObject({
      code: 'WORKSHOP_BOARD_ORDER_NOT_FOUND',
      orderId: graz.id,
    });
    expect(await mechanicOf(graz.id)).toBe(sickId);
  });

  it('ends running labor time only when confirmed', async () => {
    const order = await createOrder();
    const task = await prisma.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: order.id,
        title: 'Brake',
        status: 'IN_PROGRESS',
      },
    });
    const entry = await prisma.laborEntry.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: task.id,
        employee_id: sickId,
        started_at: new Date(),
      },
    });

    const refused = await reassign([move(order.id)]).expect(409);
    expect(refused.body).toMatchObject({
      code: 'WORKSHOP_BOARD_HANDOVER_CONFIRMATION_REQUIRED',
      orderId: order.id,
      orderNumber: order.order_number,
    });
    expect(await mechanicOf(order.id)).toBe(sickId);

    await reassign([{ ...move(order.id), endRunningTime: true }]).expect(201);
    const closed = await prisma.laborEntry.findFirstOrThrow({
      where: { id: entry.id, tenant_id: tenantId },
    });
    expect(closed.ended_at).not.toBeNull();
  });

  it('refuses the preview for a mechanic without booked absence', async () => {
    const { body } = await preview(presentId).expect(422);
    expect(body.code).toBe('WORKSHOP_BOARD_MECHANIC_NOT_ABSENT');
  });

  it('offers no bulk handover on a half-day absence with an afternoon appointment', async () => {
    const halfDayId = await employee('Half Day Mechanic', siteId);
    await bookLeave(halfDayId, 0, 0, 'MORNING');
    const order = await createOrder({ startsInDays: 0, mechanic: halfDayId });
    const afternoon = new Date(today.getTime() + 13 * 3_600_000);
    await prisma.workshopOrder.update({
      where: { id: order.id, tenant_id: tenantId },
      data: {
        scheduled_start_at: afternoon,
        scheduled_end_at: new Date(afternoon.getTime() + 3_600_000),
      },
    });

    const { body } = await preview(halfDayId).expect(422);

    expect(body.code).toBe('WORKSHOP_BOARD_MECHANIC_NOT_ABSENT');
  });

  it('rejects a TECH token with 403 on preview and save', async () => {
    const tech = await createMemberBearer(
      app.get<PrismaService>(PrismaService),
      app.get<AuthService>(AuthService),
      tenant,
      'TECH',
    );
    const order = await createOrder();
    await preview(sickId, tech).expect(403);
    await reassign([move(order.id)], tech).expect(403);
    expect(await mechanicOf(order.id)).toBe(sickId);
  });
});
