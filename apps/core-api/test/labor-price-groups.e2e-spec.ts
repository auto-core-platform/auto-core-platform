import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type GroupBody = {
  id: string;
  code: string;
  name: string;
  hourly_rate: number;
  is_active: boolean;
};

describe('Labor price groups (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let otherTenant: TestTenantResult;
  let ownerBearer: string;
  let otherBearer: string;
  let adminBearer: string;
  let salesBearer: string;
  let techBearer: string;
  let groupId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get<PrismaService>(PrismaService);
    tenant = await createTestTenant(prisma);
    otherTenant = await createTestTenant(prisma);
    const auth = app.get(AuthService);
    ownerBearer = `Bearer ${createTestAuthToken(auth, tenant)}`;
    otherBearer = `Bearer ${createTestAuthToken(auth, otherTenant)}`;
    adminBearer = await createMemberBearer(prisma, auth, tenant, 'ADMIN');
    salesBearer = await createMemberBearer(prisma, auth, tenant, 'SALES');
    techBearer = await createMemberBearer(prisma, auth, tenant, 'TECH');
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  const api = () => request(app.getHttpServer());

  it('creates a group and lists it with code, name and rate', async () => {
    const created = await api()
      .post('/api/labor/price-groups')
      .set('Authorization', ownerBearer)
      .send({ code: 'SYN-A', name: 'Synthetic A', hourly_rate: 95.5 })
      .expect(201);
    const body = created.body as GroupBody;
    groupId = body.id;
    expect(body).toMatchObject({
      code: 'SYN-A',
      name: 'Synthetic A',
      hourly_rate: 95.5,
      is_active: true,
    });

    const list = await api()
      .get('/api/labor/price-groups')
      .set('Authorization', adminBearer)
      .expect(200);
    expect((list.body as { data: GroupBody[] }).data).toEqual([
      expect.objectContaining({
        id: groupId,
        code: 'SYN-A',
        name: 'Synthetic A',
        hourly_rate: 95.5,
      }),
    ]);
  });

  it('rejects a duplicate code in the same tenant with 409', async () => {
    await api()
      .post('/api/labor/price-groups')
      .set('Authorization', ownerBearer)
      .send({ code: 'SYN-A', name: 'Other', hourly_rate: 10 })
      .expect(409);
  });

  it('rejects a negative rate with 400', async () => {
    await api()
      .post('/api/labor/price-groups')
      .set('Authorization', ownerBearer)
      .send({ code: 'SYN-NEG', name: 'Negative', hourly_rate: -1 })
      .expect(400);
  });

  it('keeps a deactivated group on the customer and blocks new assignment', async () => {
    const customer = await api()
      .post('/api/customers')
      .set('Authorization', ownerBearer)
      .send({
        type: 'PRIVATE',
        first_name: 'Synthetic',
        last_name: 'Customer',
        labor_price_group_id: groupId,
      })
      .expect(201);
    const customerId = (customer.body as { id: string }).id;
    expect(customer.body).toMatchObject({ labor_price_group_id: groupId });

    await api()
      .patch(`/api/labor/price-groups/${groupId}`)
      .set('Authorization', ownerBearer)
      .send({ is_active: false, hourly_rate: 120 })
      .expect(200);

    const read = await api()
      .get(`/api/customers/${customerId}`)
      .set('Authorization', ownerBearer)
      .expect(200);
    expect(read.body).toMatchObject({ labor_price_group_id: groupId });

    await api()
      .post('/api/customers')
      .set('Authorization', ownerBearer)
      .send({
        type: 'PRIVATE',
        first_name: 'Synthetic',
        last_name: 'Second',
        labor_price_group_id: groupId,
      })
      .expect(400);
  });

  it('does not offer another tenant its groups and rejects foreign ids', async () => {
    const list = await api()
      .get('/api/labor/price-groups')
      .set('Authorization', otherBearer)
      .expect(200);
    expect((list.body as { data: GroupBody[] }).data).toEqual([]);

    await api()
      .patch(`/api/labor/price-groups/${groupId}`)
      .set('Authorization', otherBearer)
      .send({ name: 'Hijack' })
      .expect(404);

    await api()
      .post('/api/customers')
      .set('Authorization', otherBearer)
      .send({
        type: 'PRIVATE',
        first_name: 'Synthetic',
        last_name: 'Foreign',
        labor_price_group_id: groupId,
      })
      .expect(400);
  });

  it('answers 403 for roles other than OWNER and ADMIN on writes', async () => {
    for (const bearer of [salesBearer, techBearer]) {
      await api()
        .post('/api/labor/price-groups')
        .set('Authorization', bearer)
        .send({ code: 'SYN-X', name: 'Denied', hourly_rate: 1 })
        .expect(403);
      await api()
        .patch(`/api/labor/price-groups/${groupId}`)
        .set('Authorization', bearer)
        .send({ name: 'Denied' })
        .expect(403);
    }
    await api()
      .get('/api/labor/price-groups')
      .set('Authorization', techBearer)
      .expect(403);
  });

  it('has no delete endpoint', async () => {
    await api()
      .delete(`/api/labor/price-groups/${groupId}`)
      .set('Authorization', ownerBearer)
      .expect(404);
    const left = await createTenantAwarePrisma(
      prisma,
      tenant.tenantId,
    ).laborPriceGroup.count({ where: { id: groupId } });
    expect(left).toBe(1);
  });
});
