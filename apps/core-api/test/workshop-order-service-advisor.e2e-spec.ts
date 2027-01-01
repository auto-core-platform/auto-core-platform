import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createSiteMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  deleteAuditLogsForTest,
  resolveTestMainSiteId,
  seedTestEmployee,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const ORDERS = '/api/workshop/orders';
const HOUR = 3_600_000;

type Change = { field: string; before: string | null; after: string | null };

describe('Service adviser of a workshop order (AUT-4906 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let siteId: string;
  let vehicleId: string;
  let customerId: string;
  /** The signed-in user with the employee "Eva Berger". */
  let eva: string;
  let evaId: string;
  let lukasId: string;
  /** A user without an employee. */
  let unlinked: string;
  let orderSeq = 0;

  const api = () => request(app.getHttpServer());

  const createVehicle = () =>
    prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2021,
      },
    });

  async function seedOrder(
    advisorId: string | null,
    status: 'IN_PROGRESS' | 'INVOICED' = 'IN_PROGRESS',
  ) {
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        order_number: `WO-SA-${++orderSeq}`,
        vehicle_id: vehicleId,
        status,
        service_advisor_id: advisorId,
      },
    });
    return order.id;
  }

  const assign = (
    ids: string[],
    expected: string | null,
    target: string,
    bearer = eva,
  ) =>
    api()
      .post(`${ORDERS}/service-advisor/bulk`)
      .set('Authorization', bearer)
      .send({
        serviceAdvisorId: target,
        orders: ids.map((id) => ({ id, expectedServiceAdvisorId: expected })),
      });

  /** Receives a car through the real create path and reads the stored adviser. */
  async function receive(bearer: string, body: object) {
    const created = await api()
      .post(ORDERS)
      .set('Authorization', bearer)
      .send({ customerId, odometer: 5000, fuelLevel: 50, ...body })
      .expect(201);
    const order = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: created.body.id, tenant_id: tenant.tenantId },
    });
    return { id: order.id, adviser: order.service_advisor_id };
  }

  /** A planned appointment for a car of its own. */
  async function seedAppointment(advisorId: string | null) {
    const { id } = await createVehicle();
    const start = new Date(Date.now() + 48 * HOUR);
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        order_number: `WO-SA-${++orderSeq}`,
        customer_id: customerId,
        vehicle_id: id,
        status: 'SCHEDULED',
        scheduled_start_at: start,
        scheduled_end_at: new Date(start.getTime() + HOUR),
        service_advisor_id: advisorId,
      },
    });
    return { vehicleId: id, scheduledOrderId: order.id };
  }

  const patch = (id: string, body: object) =>
    api().patch(`${ORDERS}/${id}`).set('Authorization', eva).send(body);

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'wo-advisor');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    const auth = app.get(AuthService);
    eva = `Bearer ${createTestAuthToken(auth, tenant)}`;
    unlinked = await createSiteMemberBearer(
      basePrisma,
      auth,
      tenant,
      'SALES',
      siteId,
    );
    const user = await basePrisma.user.findUniqueOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
    });
    const employee = (name: string, userId?: string) =>
      seedTestEmployee(prisma, {
        tenantId: tenant.tenantId,
        name,
        role: 'SERVICE_ADVISOR',
        userId,
      });
    evaId = (await employee('Eva Berger', user.id)).id;
    lukasId = (await employee('Lukas Hofer')).id;
    vehicleId = (await createVehicle()).id;
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Lena',
        last_name: 'Laufkunde',
        type: 'PRIVATE',
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      },
    });
    customerId = customer.id;
  });

  beforeEach(async () => {
    await prisma.workshopOrder.deleteMany({
      where: { tenant_id: tenant.tenantId },
    });
  });

  afterAll(async () => {
    await deleteAuditLogsForTest(prisma);
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  it('stores the creator as adviser, and nobody for a user without an employee', async () => {
    const first = await createVehicle();
    const second = await createVehicle();

    const byEva = await receive(eva, { vehicleId: first.id });
    const byUnlinked = await receive(unlinked, { vehicleId: second.id });

    expect(byEva.adviser).toBe(evaId);
    expect(byUnlinked.adviser).toBeNull();
  });

  it('makes the receiving adviser the adviser of an appointment that has none', async () => {
    const empty = await seedAppointment(null);
    const taken = await seedAppointment(lukasId);

    expect(await receive(eva, empty)).toEqual({
      id: empty.scheduledOrderId,
      adviser: evaId,
    });
    expect(await receive(eva, taken)).toEqual({
      id: taken.scheduledOrderId,
      adviser: lukasId,
    });
  });

  it('hands ten orders over, leaves the invoiced one and writes one history entry each', async () => {
    const open: string[] = [];
    for (let index = 0; index < 10; index += 1) {
      open.push(await seedOrder(evaId));
    }
    const invoiced = await seedOrder(evaId, 'INVOICED');

    const { body } = await assign([...open, invoiced], evaId, lukasId).expect(
      200,
    );

    expect(body).toEqual({
      changed: 10,
      unchanged: 0,
      failed: [
        {
          orderId: invoiced,
          orderNumber: expect.any(String),
          code: 'WORKSHOP_ORDER_ALREADY_INVOICED',
        },
      ],
    });
    for (const id of open) {
      const history = await api()
        .get(`${ORDERS}/${id}/history`)
        .set('Authorization', eva)
        .expect(200);
      const changes = (history.body.data as { changes: Change[] }[])
        .flatMap((entry) => entry.changes)
        .filter((change) => change.field === 'serviceAdvisor');
      expect(changes).toEqual([
        {
          field: 'serviceAdvisor',
          before: 'Eva Berger',
          after: 'Lukas Hofer',
        },
      ]);
    }

    const repeated = await assign(open, evaId, lukasId).expect(200);
    expect(repeated.body).toEqual({ changed: 0, unchanged: 10, failed: [] });
  });

  it('refuses the handover for accounting', async () => {
    const order = await seedOrder(evaId);
    const accounting = await createSiteMemberBearer(
      basePrisma,
      app.get(AuthService),
      tenant,
      'ACCOUNTING',
      siteId,
    );

    await assign([order], evaId, lukasId, accounting).expect(403);

    const stored = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: order, tenant_id: tenant.tenantId },
    });
    expect(stored.service_advisor_id).toBe(evaId);
  });

  it('filters by own orders, by nobody and by person in both list modes', async () => {
    const mine = await seedOrder(evaId);
    const other = await seedOrder(lukasId);
    const nobody = await seedOrder(null);

    const ids = (body: { data: { id: string }[] }) =>
      body.data.map((order) => order.id).sort();
    const listed = async (bearer: string, serviceAdvisorIds: string) => {
      const offset = await api()
        .get(ORDERS)
        .query({ serviceAdvisorIds })
        .set('Authorization', bearer)
        .expect(200);
      const handshake = await api()
        .post('/api/auth/scope-context')
        .set('Authorization', bearer)
        .expect(200);
      const cursor = await api()
        .get(ORDERS)
        .query({ serviceAdvisorIds, pagination: 'cursor' })
        .set('Authorization', bearer)
        .set(SCOPE_CONTEXT_HEADER, handshake.body.scopeContext as string)
        .expect(200);
      expect(ids(cursor.body)).toEqual(ids(offset.body));
      return ids(offset.body);
    };

    expect(await listed(eva, 'me')).toEqual([mine]);
    expect(await listed(unlinked, 'me')).toEqual([]);
    expect(await listed(eva, 'none')).toEqual([nobody]);
    expect(await listed(eva, `me,${lukasId}`)).toEqual([mine, other].sort());
  });

  it('keeps the name of a former employee and refuses to set them anew', async () => {
    const former = await seedTestEmployee(prisma, {
      tenantId: tenant.tenantId,
      name: 'Karl Alt',
      role: 'SERVICE_ADVISOR',
      isActive: false,
    });
    const theirs = await seedOrder(former.id);
    const free = await seedOrder(null);

    const detail = await api()
      .get(`${ORDERS}/${theirs}`)
      .set('Authorization', eva)
      .expect(200);
    expect(detail.body).toMatchObject({
      service_advisor_id: former.id,
      service_advisor_name: 'Karl Alt',
      service_advisor_active: false,
    });

    await patch(theirs, { notes: 'x', serviceAdvisorId: former.id }).expect(
      200,
    );
    const refused = await patch(free, { serviceAdvisorId: former.id }).expect(
      422,
    );
    expect(refused.body.code).toBe('WORKSHOP_ORDER_SERVICE_ADVISOR_INVALID');
    await assign([free], null, former.id).expect(422);
  });

  it('answers 409 when somebody else changed the adviser meanwhile', async () => {
    const order = await seedOrder(lukasId);

    const stale = await patch(order, {
      serviceAdvisorId: evaId,
      expectedServiceAdvisorId: null,
    }).expect(409);

    expect(stale.body.code).toBe('WORKSHOP_ORDER_FIELD_STALE');
  });
});
