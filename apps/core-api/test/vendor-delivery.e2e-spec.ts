import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { suggestDeliveryDay } from '../src/purchase/purchase-order-delivery-suggestion.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

describe('Supplier delivery data (AUT-3723 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let other: Awaited<ReturnType<typeof createTestTenant>>;
  let admin: string;
  /** The tenant owner works on the MAIN site. */
  let owner: string;
  let tech: string;
  let foreign: string;
  let vendorId: string;

  const api = () => request(app.getHttpServer());
  const put = (auth: string, payload: Record<string, unknown>) =>
    api()
      .put(`/api/vendors/${vendorId}`)
      .set('Authorization', auth)
      .send(payload);
  const order = () =>
    api()
      .post('/api/purchase-orders')
      .set('Authorization', owner)
      .send({ vendorId, items: [] })
      .expect(201);
  const expectedDay = () => {
    const day = suggestDeliveryDay({
      now: new Date(),
      timeZone: 'Europe/Vienna',
      terms: { delivery_lead_days: 2, order_cutoff_time: null },
      holidays: [],
    });
    return `${day}T00:00:00.000Z`;
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    basePrisma = app.get(PrismaService);
    const authService = app.get(AuthService);
    tenant = await createTestTenant(basePrisma, 'aut3723');
    other = await createTestTenant(basePrisma, 'aut3723-other');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    admin = await createMemberBearer(basePrisma, authService, tenant, 'ADMIN');
    tech = await createMemberBearer(basePrisma, authService, tenant, 'TECH');
    owner = `Bearer ${createTestAuthToken(authService, tenant)}`;
    foreign = `Bearer ${createTestAuthToken(authService, other)}`;
  });

  beforeEach(async () => {
    vendorId = (
      await prisma.vendor.create({
        data: { tenant_id: tenant.tenantId, name: 'Delivery Vendor' },
      })
    ).id;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await cleanupTestTenantGraph(
      createTenantAwarePrisma(basePrisma, other.tenantId),
      other.tenantId,
    );
    await teardownTestApp(app);
  });

  it('WHEN the supplier has a lead time THEN a new order proposes a date that can be changed', async () => {
    await put(admin, { deliveryLeadDays: 2 }).expect(200);

    const before = expectedDay();
    const { body } = await order();
    expect([before, expectedDay()]).toContain(body.expected_delivery_date);

    const later = new Date(body.expected_delivery_date);
    later.setUTCDate(later.getUTCDate() + 7);
    const patched = await api()
      .patch(`/api/purchase-orders/${body.id}`)
      .set('Authorization', owner)
      .send({ expectedDeliveryDate: later.toISOString().slice(0, 10) })
      .expect(200);
    expect(patched.body.expected_delivery_date).toBe(later.toISOString());
  });

  it('WHEN the supplier has no lead time THEN the new order has no date', async () => {
    const { body } = await order();
    expect(body.expected_delivery_date).toBeNull();
  });

  it('stores addresses, rejects a non-web link and keeps other tenants and roles out', async () => {
    const saved = await put(admin, {
      orderCutoffTime: '14:00',
      orderPortalUrl: 'https://portal.example',
      extraAddresses: [{ kind: 'RETURN', street: 'Dock 3' }],
    }).expect(200);
    expect(saved.body).toMatchObject({
      order_cutoff_time: '14:00',
      order_portal_url: 'https://portal.example',
      extra_addresses: [{ kind: 'RETURN', street: 'Dock 3' }],
    });

    await put(admin, { orderPortalUrl: 'javascript:alert(1)' }).expect(400);
    await put(tech, { deliveryLeadDays: 1 }).expect(403);
    await put(foreign, { deliveryLeadDays: 1 }).expect(404);
  });
});
