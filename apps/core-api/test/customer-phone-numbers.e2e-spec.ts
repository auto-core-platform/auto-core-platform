import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import {
  createEstimateTestApp,
  createOrderWithTask,
  enableEstimateSend,
} from './support/estimate-test-app.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const MOBILE = { phone: '0664 4905100', kind: 'MOBILE', note: null };
const WORK = { phone: '0316 4905200', kind: 'WORK', note: 'bis 16 Uhr' };

describe('Several phone numbers per customer (AUT-4905, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let token: string;
  let otherToken: string;
  let restoreEstimateSend: () => void;

  const headers = (bearer = token) => ({ Authorization: `Bearer ${bearer}` });
  const get = (path: string, query: object = {}, bearer = token) =>
    request(app.getHttpServer())
      .get(`/api${path}`)
      .query(query)
      .set(headers(bearer));
  const patch = (id: string, body: object) =>
    request(app.getHttpServer())
      .patch(`/api/customers/${id}`)
      .set(headers())
      .send(body);

  /** A customer with a mobile as preferred and a work number. */
  async function createCustomer(): Promise<string> {
    const { id } = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        type: 'PRIVATE',
        first_name: 'Anna',
        last_name: 'Beispiel',
        email: `phones-${randomUUID()}@example.com`,
        address_street: 'Hauptstraße 2',
        address_zip: '8010',
        address_city: 'Graz',
        address_country: 'AT',
      },
      select: { id: true },
    });
    await patch(id, { phone_numbers: [MOBILE, WORK] }).expect(200);
    return id;
  }

  beforeAll(async () => {
    restoreEstimateSend = enableEstimateSend();
    app = await createEstimateTestApp('e2e-customer-phone-numbers');
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'aut4905a');
    const other = await createTestTenant(basePrisma, 'aut4905b');
    tenantId = tenant.tenantId;
    otherTenantId = other.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    token = createTestAuthToken(app.get(AuthService), tenant);
    otherToken = createTestAuthToken(app.get(AuthService), other);
    await seedReadySellerAndAccountingProfile(prisma, tenantId);
  });

  afterAll(async () => {
    restoreEstimateSend();
    if (!app) return;
    try {
      await prisma.domainEventConsumerDelivery.deleteMany({
        where: { tenant_id: tenantId },
      });
      await cleanupTestTenantGraph(basePrisma, tenantId);
      await cleanupTestTenantGraph(basePrisma, otherTenantId);
    } finally {
      await teardownTestApp(app, basePrisma);
    }
  });

  it('finds the customer by the work number in list, search and duplicate check, in this tenant only', async () => {
    const id = await createCustomer();
    const typed = '+43 316 4905200';
    const findAll = async (bearer: string) => {
      const list = await get('/customers', { search: typed }, bearer).expect(
        200,
      );
      const search = await get('/search', { q: typed }, bearer).expect(200);
      const duplicates = await get(
        '/customers/duplicate-check',
        { phone: typed },
        bearer,
      ).expect(200);
      const groups = search.body.groups as Array<{
        type: string;
        results: Array<{ id: string }>;
      }>;
      return {
        list: (list.body.data as Array<{ id: string }>).map((row) => row.id),
        search: groups
          .filter((group) => group.type === 'customer')
          .flatMap((group) => group.results.map((hit) => hit.id)),
        duplicates: (
          duplicates.body.data as Array<{ id: string; phone: string }>
        ).map((hit) => [hit.id, hit.phone]),
      };
    };

    expect(await findAll(token)).toEqual({
      list: [id],
      search: [id],
      duplicates: [[id, WORK.phone]],
    });
    expect(await findAll(otherToken)).toEqual({
      list: [],
      search: [],
      duplicates: [],
    });
  });

  it('prints the new preferred number on a new estimate and leaves the sent one unchanged', async () => {
    const customerId = await createCustomer();
    const sendEstimate = async () => {
      const { orderId, taskId } = await createOrderWithTask({
        app,
        prisma,
        headers: headers(),
        tenantId,
        customerId,
      });
      await request(app.getHttpServer())
        .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
        .set(headers())
        .send({
          expectedLineItemsVersion: 0,
          items: [
            {
              type: 'LABOR',
              itemNo: 'LAB-SVC',
              description: 'Service',
              qty: 1,
              unitPrice: 80,
            },
          ],
        })
        .expect(200);
      const created = await request(app.getHttpServer())
        .post(`/api/workshop/orders/${orderId}/estimates`)
        .set(headers())
        .send({})
        .expect(201);
      const versionId = created.body.versions[0].id as string;
      await request(app.getHttpServer())
        .post(`/api/workshop/estimates/${versionId}/send`)
        .set(headers())
        .expect(200);
      return { orderId, versionId };
    };
    const printedPhone = async (versionId: string) =>
      (await get(`/workshop/estimates/${versionId}`).expect(200)).body.snapshot
        .customer.phone as string;

    const before = await sendEstimate();
    await patch(customerId, { phone_numbers: [WORK, MOBILE] }).expect(200);
    const after = await sendEstimate();

    expect(await printedPhone(before.versionId)).toBe(MOBILE.phone);
    expect(await printedPhone(after.versionId)).toBe(WORK.phone);
    const order = await get(`/workshop/orders/${after.orderId}`).expect(200);
    expect(order.body.customer).toMatchObject({
      phone: WORK.phone,
      further_phones: [MOBILE],
    });
  });

  it('refuses a list changed by someone else in the meantime', async () => {
    const id = await createCustomer();
    const seen = [MOBILE, WORK];
    await patch(id, {
      phone_numbers: [WORK, MOBILE],
      expected_values: { phone_numbers: seen },
    }).expect(200);

    const res = await patch(id, {
      phone_numbers: [MOBILE],
      expected_values: { phone_numbers: seen },
    }).expect(409);

    expect(res.body.code).toBe('CUSTOMER_FIELD_CONFLICT');
    const stored = await get(`/customers/${id}`).expect(200);
    expect(stored.body.phone_numbers).toEqual([WORK, MOBILE]);
  });

  it('refuses the same number twice and keeps the stored list', async () => {
    const id = await createCustomer();

    const res = await patch(id, {
      phone_numbers: [MOBILE, { phone: '+43 664 4905100', kind: 'WORK' }],
    }).expect(400);

    expect(res.body).toMatchObject({
      code: 'CUSTOMER_PHONE_DUPLICATE',
      field_issues: [{ field: 'phone_numbers.1.phone', code: 'duplicate' }],
    });
    const stored = await get(`/customers/${id}`).expect(200);
    expect(stored.body.phone_numbers).toEqual([MOBILE, WORK]);
  });
});
