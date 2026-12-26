import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** AUT-4447: two people editing one customer must not undo each other. */
describe('Customer concurrent edit (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let authToken: string;
  let otherToken: string;

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'customer-conflict');
    const other = await createTestTenant(basePrisma, 'customer-conflict-other');
    tenantId = tenant.tenantId;
    otherTenantId = other.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authToken = createTestAuthToken(app.get(AuthService), tenant);
    otherToken = createTestAuthToken(app.get(AuthService), other);
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await cleanupTestTenantGraph(basePrisma, otherTenantId);
    await teardownTestApp(app);
  });

  const call = (
    method: 'get' | 'patch' | 'post',
    path: string,
    token = authToken,
  ) =>
    request(app.getHttpServer())
      [method](`/api/customers${path}`)
      .set('Authorization', `Bearer ${token}`);

  const patch = (id: string, body: object, token = authToken) =>
    call('patch', `/${id}`, token).send(body);

  const create = async () => {
    const res = await call('post', '')
      .send({
        type: 'PRIVATE',
        first_name: 'Max',
        last_name: 'Mustermann',
        phone: '0664 1000001',
      })
      .expect(201);
    return res.body.id as string;
  };

  const stored = (id: string) =>
    prisma.customer.findFirstOrThrow({ where: { id, tenant_id: tenantId } });

  const historyValues = async (id: string) => {
    const res = await call('get', `/${id}/activity?types=audit`).expect(200);
    return (res.body.data as Array<{ summary: { values?: object } }>).flatMap(
      (item) => (item.summary.values ? [item.summary.values] : []),
    );
  };

  it('refuses the same field changed meanwhile with CUSTOMER_FIELD_CONFLICT and changes nothing', async () => {
    const id = await create();
    const seen = { phone: '0664 1000001' };
    await patch(id, {
      phone: '0664 2000002',
      expected_values: seen,
    }).expect(200);

    const res = await patch(id, {
      phone: '0664 3000003',
      address_city: 'Wien',
      expected_values: { ...seen, address_city: null },
    }).expect(409);

    expect(res.body.code).toBe('CUSTOMER_FIELD_CONFLICT');
    expect(await stored(id)).toMatchObject({
      phone: '0664 2000002',
      address_city: null,
    });
  });

  it('keeps changes to different fields from two people', async () => {
    const id = await create();

    await patch(id, {
      phone: '0664 2000002',
      expected_values: { phone: '0664 1000001' },
    }).expect(200);
    await patch(id, {
      address_city: 'Wien',
      expected_values: { address_city: null },
    }).expect(200);

    expect(await stored(id)).toMatchObject({
      phone: '0664 2000002',
      address_city: 'Wien',
    });
  });

  it('accepts a save when the other person entered the same value', async () => {
    const id = await create();
    const body = {
      phone: '0664 2000002',
      expected_values: { phone: '0664 1000001' },
    };

    await patch(id, body).expect(200);
    await patch(id, body).expect(200);
  });

  it('lets one of two saves at the same moment win and refuses the other', async () => {
    const id = await create();
    const save = (phone: string) =>
      patch(id, { phone, expected_values: { phone: '0664 1000001' } });

    const results = await Promise.all([
      save('0664 2000002'),
      save('0664 3000003'),
    ]);

    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
  });

  it('refuses a payment term changed meanwhile on the payment-terms route', async () => {
    const id = await create();
    const save = (payment_terms_days: number) =>
      call('patch', `/${id}/payment-terms`).send({
        payment_terms_days,
        expected_values: { payment_terms_days: null },
      });

    await save(14).expect(200);
    const res = await save(30).expect(409);

    expect(res.body.code).toBe('CUSTOMER_FIELD_CONFLICT');
    expect((await stored(id)).payment_terms_days).toBe(14);
  });

  it('keeps a payment mode changed meanwhile when the other person changes only the days', async () => {
    const id = await create();
    const save = (body: object) =>
      call('patch', `/${id}/payment-terms`).send(body);
    await save({ payment_terms_days: 14 }).expect(200);
    await save({
      payment_mode: 'IMMEDIATE',
      expected_values: { payment_mode: 'ON_ACCOUNT' },
    }).expect(200);

    const res = await save({
      payment_terms_days: 30,
      payment_mode: 'ON_ACCOUNT',
      expected_values: { payment_terms_days: 14, payment_mode: 'ON_ACCOUNT' },
    }).expect(409);
    expect(res.body.code).toBe('CUSTOMER_FIELD_CONFLICT');
    // What the page sends next: without the mode the user did not touch.
    await save({
      payment_terms_days: 30,
      expected_values: { payment_terms_days: 14 },
    }).expect(200);

    expect(await stored(id)).toMatchObject({
      payment_mode: 'IMMEDIATE',
      payment_terms_days: 30,
    });
  });

  it('shows the payer requirements and the default payer by name in the history', async () => {
    const id = await create();
    const payer = await create();
    await patch(id, {
      requires_order_number: true,
      requires_approval: true,
      default_bill_to_customer_id: payer,
    }).expect(200);

    expect(await historyValues(id)).toEqual([
      {
        requires_order_number: { from: false, to: true },
        requires_approval: { from: false, to: true },
        default_bill_to_customer_id: { from: null, to: 'Max Mustermann' },
      },
    ]);
  });

  it('shows old and new value in the history and returns the stored values nowhere else', async () => {
    const id = await create();
    await patch(id, { phone: '0664 2000002' }).expect(200);

    expect(await historyValues(id)).toEqual([
      { phone: { from: '0664 1000001', to: '0664 2000002' } },
    ]);
    const detail = await call('get', `/${id}`).expect(200);
    expect(detail.body).not.toHaveProperty('field_history');
    const audit = await prisma.auditLog.findMany({
      where: { tenant_id: tenantId, entity_id: id },
    });
    expect(JSON.stringify(audit)).not.toContain('2000002');
  });

  it('removes the old values with an erasure', async () => {
    const id = await create();
    await patch(id, { phone: '0664 2000002' }).expect(200);

    await call('post', `/${id}/erase`).expect(201);

    expect(await historyValues(id)).toEqual([]);
    const row = await prisma.customer.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
      select: { field_history: true },
    });
    expect(row.field_history).toBeNull();
  });

  it('stays inside the tenant', async () => {
    const id = await create();

    await patch(
      id,
      { phone: '0664 9000009', expected_values: { phone: '0664 1000001' } },
      otherToken,
    ).expect(404);

    expect((await stored(id)).phone).toBe('0664 1000001');
  });
});
