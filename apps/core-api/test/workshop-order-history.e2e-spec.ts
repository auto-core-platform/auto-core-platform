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
  createSiteMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  deleteAuditLogsForTest,
  seedTestEmployee,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type Change = { field: string; before: string | null; after: string | null };
type Entry = {
  kind: string;
  actorName: string | null;
  changes: Change[];
};

describe('Workshop order history (AUT-4037 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let testTenant: TestTenantResult;
  let tenantId: string;
  let advisor: { Authorization: string };
  let tech: { Authorization: string };
  let customerId: string;

  const api = () => request(app.getHttpServer());

  async function createOrder() {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        vin: `VIN-HI-${randomUUID()}`,
        customer_id: customerId,
      },
    });
    const created = await api()
      .post('/api/workshop/orders')
      .set(advisor)
      .send({ customerId, vehicleId: vehicle.id, odometer: 1000, fuelLevel: 50 })
      .expect(201);
    return created.body.id as string;
  }

  const history = (orderId: string, headers = advisor) =>
    api().get(`/api/workshop/orders/${orderId}/history`).set(headers);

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
    const auth = app.get(AuthService);
    const site = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    advisor = {
      Authorization: await createSiteMemberBearer(
        basePrisma,
        auth,
        testTenant,
        'SALES',
        site.id,
      ),
    };
    await basePrisma.user.update({
      where: { firebaseUid: `e2e-sales-${tenantId}` },
      data: { firstName: 'Lukas', lastName: 'Hofer' },
    });
    tech = {
      Authorization: await createSiteMemberBearer(
        basePrisma,
        auth,
        testTenant,
        'TECH',
        site.id,
      ),
    };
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

  afterAll(async () => {
    await deleteAuditLogsForTest(prisma);
    await prisma.workshopTask.deleteMany();
    await prisma.workshopOrder.deleteMany();
    await prisma.vehicle.deleteMany();
    await prisma.employee.deleteMany();
    await prisma.customer.deleteMany();
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app, basePrisma);
  });

  it('records creation, pickup time, problem, mechanic, handover and cancellation with person and old value', async () => {
    const mechanic = await seedTestEmployee(prisma, {
      tenantId,
      name: 'Eva Berger',
      role: 'MECHANIC',
    });
    const orderId = await createOrder();
    // Derived from now, so the appointment is never in the past.
    const firstPickup = new Date(Date.now() + 86_400_000).toISOString();
    const secondPickup = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const patch = (body: object) =>
      api()
        .patch(`/api/workshop/orders/${orderId}`)
        .set(advisor)
        .send(body)
        .expect(200);
    await patch({ pickupPromisedAt: firstPickup });
    await patch({ pickupPromisedAt: secondPickup, reportedIssue: 'Bremsen' });
    await api()
      .patch('/api/workshop/board/assign')
      .set(advisor)
      .send({ orderId, mechanicId: mechanic.id })
      .expect(200);
    await prisma.workshopOrder.update({
      where: { id: orderId },
      data: { status: 'COMPLETED' },
    });
    await api()
      .post(`/api/workshop/orders/${orderId}/handover`)
      .set(advisor)
      .expect(200);

    const cancelledId = await createOrder();
    await api()
      .post(`/api/workshop/orders/${cancelledId}/cancel`)
      .set(advisor)
      .send({ reason: 'DUPLICATE' })
      .expect(200);

    const entries = (await history(orderId).expect(200)).body.data as Entry[];
    const changes = entries.flatMap((entry) => entry.changes);
    expect(entries.at(-1)).toMatchObject({
      kind: 'CREATED',
      actorName: 'Lukas Hofer',
    });
    expect(changes).toContainEqual({
      field: 'pickupTime',
      before: firstPickup,
      after: secondPickup,
    });
    expect(changes).toContainEqual(
      expect.objectContaining({ field: 'reportedIssue', after: 'Bremsen' }),
    );
    expect(changes).toContainEqual({
      field: 'mechanic',
      before: null,
      after: 'Eva Berger',
    });
    expect(changes.filter((change) => change.field === 'handover')).toHaveLength(
      1,
    );
    expect(
      entries.find((entry) =>
        entry.changes.some((change) => change.field === 'handover'),
      )?.actorName,
    ).toBe('Lukas Hofer');

    const cancelled = (await history(cancelledId).expect(200)).body
      .data as Entry[];
    expect(cancelled.flatMap((entry) => entry.changes)).toContainEqual(
      expect.objectContaining({ field: 'status', after: 'CANCELLED' }),
    );
  });

  it('shows only the creation for an untouched order', async () => {
    const orderId = await createOrder();
    const entries = (await history(orderId).expect(200)).body.data as Entry[];
    expect(entries.map((entry) => entry.kind)).toEqual(['CREATED']);
  });

  it('refuses TECH with 403', async () => {
    const orderId = await createOrder();
    await history(orderId, tech).expect(403);
  });

  it('answers 404 for another tenant and for another site', async () => {
    const orderId = await createOrder();
    const other = await createTestTenant(basePrisma);
    try {
      await history(orderId, {
        Authorization: `Bearer ${createTestAuthToken(app.get(AuthService), other)}`,
      }).expect(404);
    } finally {
      await cleanupTestTenantGraph(basePrisma, other.tenantId);
    }
    const legalEntity = await prisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    const otherSite = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: legalEntity.id,
        code: 'WEST',
        name: 'West site',
        timezone: 'Europe/Vienna',
        slot_minutes: 30,
        holiday_country_iso: 'AT',
        is_active: true,
      },
    });
    await prisma.workshopOrder.update({
      where: { id: orderId },
      data: { site_id: otherSite.id },
    });
    await history(orderId).expect(404);
  });
});
