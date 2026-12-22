import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { WorkshopOrderStatus } from '@prisma/client';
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
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Workshop order vehicle handover (AUT-2650 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let testTenant: TestTenantResult;
  let token: string;
  let customerId: string;

  const api = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${token}` });

  async function setRole(role: 'ADMIN' | 'TECH') {
    await prisma.tenantMember.updateMany({
      where: { tenant_id: tenantId },
      data: { role },
    });
  }

  async function createOrder(status: WorkshopOrderStatus) {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        vin: `VIN-HO-${randomUUID()}`,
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
    const orderId = created.body.id as string;
    await prisma.workshopOrder.update({
      where: { id: orderId },
      data: { status },
    });
    return orderId;
  }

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
    await prisma.workshopTask.deleteMany();
    await prisma.workshopOrder.deleteMany();
    await prisma.vehicle.deleteMany();
    await prisma.customer.deleteMany();
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app, basePrisma);
  });

  it('hands over a COMPLETED order without any invoice, audits it once and keeps the status', async () => {
    const orderId = await createOrder('COMPLETED');
    const first = await api()
      .post(`/api/workshop/orders/${orderId}/handover`)
      .set(auth())
      .expect(200);
    expect(first.body.orderId).toBe(orderId);
    expect(typeof first.body.vehicleHandedOverAt).toBe('string');

    const again = await api()
      .post(`/api/workshop/orders/${orderId}/handover`)
      .set(auth())
      .expect(200);
    expect(again.body.vehicleHandedOverAt).toBe(first.body.vehicleHandedOverAt);

    const detail = await api()
      .get(`/api/workshop/orders/${orderId}`)
      .set(auth())
      .expect(200);
    expect(detail.body.status).toBe('COMPLETED');
    expect(detail.body.vehicle_handed_over_at).toBe(
      first.body.vehicleHandedOverAt,
    );
    const audits = await prisma.auditLog.count({
      where: {
        entity_id: orderId,
        source: 'workshop-order-vehicle-handover',
      },
    });
    expect(audits).toBe(1);
  });

  it('answers 404 for an INVOICED order of another site and writes nothing (AUT-3325)', async () => {
    const orderId = await createOrder('INVOICED');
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

    await api()
      .post(`/api/workshop/orders/${orderId}/handover`)
      .set(auth())
      .expect(404);

    const row = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId },
      select: { vehicle_handed_over_at: true },
    });
    expect(row.vehicle_handed_over_at).toBeNull();
  });

  it('removes a handed-over order from the board pickup section', async () => {
    const orderId = await createOrder('COMPLETED');
    const before = await api()
      .get('/api/workshop/board/active')
      .set(auth())
      .expect(200);
    expect(
      before.body.completed.map((row: { id: string }) => row.id),
    ).toContain(orderId);
    await api()
      .post(`/api/workshop/orders/${orderId}/handover`)
      .set(auth())
      .expect(200);
    const after = await api()
      .get('/api/workshop/board/active')
      .set(auth())
      .expect(200);
    expect(
      after.body.completed.map((row: { id: string }) => row.id),
    ).not.toContain(orderId);
  });

  it.each([
    'SCHEDULED',
    'INTAKE',
    'IN_PROGRESS',
    'CANCELLED',
  ] as const)(
    'refuses the handover of a %s order with 409 and a code',
    async (status) => {
      const orderId = await createOrder(status);
      const res = await api()
        .post(`/api/workshop/orders/${orderId}/handover`)
        .set(auth())
        .expect(409);
      expect(res.body.code).toBe('WORKSHOP_ORDER_HANDOVER_NOT_COMPLETED');
      const row = await prisma.workshopOrder.findFirstOrThrow({
        where: { id: orderId },
        select: { vehicle_handed_over_at: true },
      });
      expect(row.vehicle_handed_over_at).toBeNull();
    },
  );

  it('does not hand over the order of another tenant (404)', async () => {
    const orderId = await createOrder('INVOICED');
    const other = await createTestTenant(basePrisma);
    try {
      await api()
        .post(`/api/workshop/orders/${orderId}/handover`)
        .set({
          Authorization: `Bearer ${createTestAuthToken(app.get(AuthService), other)}`,
        })
        .expect(404);
    } finally {
      await cleanupTestTenantGraph(basePrisma, other.tenantId);
    }
    const row = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId },
      select: { vehicle_handed_over_at: true },
    });
    expect(row.vehicle_handed_over_at).toBeNull();
  });

  it('refuses TECH with 403 and writes nothing', async () => {
    const orderId = await createOrder('COMPLETED');
    await setRole('TECH');
    await api()
      .post(`/api/workshop/orders/${orderId}/handover`)
      .set(auth())
      .expect(403);
    const row = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId },
      select: { vehicle_handed_over_at: true },
    });
    expect(row.vehicle_handed_over_at).toBeNull();
  });

  it('answers 404 for an unknown order', async () => {
    await api()
      .post(`/api/workshop/orders/${randomUUID()}/handover`)
      .set(auth())
      .expect(404);
  });

  async function handOver(orderId: string) {
    await api()
      .post(`/api/workshop/orders/${orderId}/handover`)
      .set(auth())
      .expect(200);
  }

  const revert = (orderId: string, headers = auth()) =>
    api().delete(`/api/workshop/orders/${orderId}/handover`).set(headers);

  const handoverRow = (orderId: string) =>
    prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId },
      select: { vehicle_handed_over_at: true, vehicle_handed_over_by: true },
    });

  const handoverAudits = (orderId: string) =>
    prisma.auditLog.count({
      where: { entity_id: orderId, source: 'workshop-order-vehicle-handover' },
    });

  it('reverts a handover: board lists the car again, history shows it, a repeat writes nothing', async () => {
    const orderId = await createOrder('COMPLETED');
    await handOver(orderId);
    await revert(orderId).expect(204);
    await revert(orderId).expect(204);

    expect(await handoverRow(orderId)).toEqual({
      vehicle_handed_over_at: null,
      vehicle_handed_over_by: null,
    });
    const board = await api()
      .get('/api/workshop/board/active')
      .set(auth())
      .expect(200);
    expect(
      board.body.completed.map((row: { id: string }) => row.id),
    ).toContain(orderId);
    expect(await handoverAudits(orderId)).toBe(2);
    const history = await api()
      .get(`/api/audit-logs?entityType=WorkshopOrder&entityId=${orderId}`)
      .set(auth())
      .expect(200);
    const reverted = history.body.data.find(
      (row: { after?: { vehicle_handed_over_at?: string | null } }) =>
        row.after?.vehicle_handed_over_at === null,
    );
    expect(reverted.before.vehicle_handed_over_at).toEqual(expect.any(String));
  });

  it('lets a car back for rework be handed over a second time', async () => {
    const orderId = await createOrder('COMPLETED');
    await handOver(orderId);
    await prisma.workshopOrder.update({
      where: { id: orderId },
      data: { status: 'IN_PROGRESS' },
    });
    await revert(orderId).expect(204);
    await prisma.workshopOrder.update({
      where: { id: orderId },
      data: { status: 'COMPLETED' },
    });
    await handOver(orderId);
    expect((await handoverRow(orderId)).vehicle_handed_over_at).not.toBeNull();
    expect(await handoverAudits(orderId)).toBe(3);
  });

  it('refuses TECH the revert with 403 and keeps the handover', async () => {
    const orderId = await createOrder('COMPLETED');
    await handOver(orderId);
    await setRole('TECH');
    await revert(orderId).expect(403);
    expect((await handoverRow(orderId)).vehicle_handed_over_at).not.toBeNull();
  });

  it('does not revert the handover of another tenant (404)', async () => {
    const orderId = await createOrder('COMPLETED');
    await handOver(orderId);
    const other = await createTestTenant(basePrisma);
    try {
      const otherToken = createTestAuthToken(app.get(AuthService), other);
      await revert(orderId, {
        Authorization: `Bearer ${otherToken}`,
      }).expect(404);
      expect((await handoverRow(orderId)).vehicle_handed_over_at).not.toBeNull();
    } finally {
      await cleanupTestTenantGraph(basePrisma, other.tenantId);
    }
  });
});
