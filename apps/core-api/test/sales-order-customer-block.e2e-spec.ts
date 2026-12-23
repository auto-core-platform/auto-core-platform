import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';

import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Sales order for a blocked customer (e2e, AUT-3361)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let adminBearer: string;
  let ownerBearer: string;
  let customerId: string;
  let freeCustomerId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    const basePrisma = app.get<PrismaService>(PrismaService);
    tenant = await createTestTenant(basePrisma);
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    const auth = app.get(AuthService);
    adminBearer = `Bearer ${createTestAuthToken(auth, tenant)}`;
    ownerBearer = await createMemberBearer(basePrisma, auth, tenant, 'OWNER');
    const siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    const owner = await basePrisma.user.update({
      where: { firebaseUid: `e2e-owner-${tenant.tenantId}` },
      data: { active_site_id: siteId },
    });
    await prisma.siteMembership.create({
      data: { tenant_id: tenant.tenantId, user_id: owner.id, site_id: siteId },
    });
    await seedReadySellerAndAccountingProfile(prisma, tenant.tenantId);
    customerId = (await seedInvoiceReadyCustomer(prisma, tenant.tenantId)).id;
    freeCustomerId = (
      await prisma.customer.create({
        data: {
          tenant_id: tenant.tenantId,
          type: 'PRIVATE',
          first_name: 'Erika',
          last_name: 'Frei',
        },
      })
    ).id;
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  const block = (block_level: 'NONE' | 'INVOICING' | 'ALL') =>
    prisma.customer.update({
      where: { id: customerId },
      data: { block_level, block_reason: 'Zahlungsverzug' },
    });

  const post = (bearer: string, extra: object = {}, customer = customerId) =>
    request(app.getHttpServer())
      .post('/api/sales-orders')
      .set('Authorization', bearer)
      .send({
        customer_id: customer,
        items: [{ description: 'Ölfilter', quantity: 1, unit_price: 10 }],
        ...extra,
      });

  const ordersOfBlocked = () =>
    prisma.salesOrder.count({
      where: { tenant_id: tenant.tenantId, customer_id: customerId },
    });

  it('WHEN the customer is fully blocked THEN no order is created and the code is CUSTOMER_BLOCKED_ORDERS', async () => {
    await block('ALL');
    const before = await ordersOfBlocked();

    const response = await post(adminBearer).expect(400);

    expect(response.body.code).toBe('CUSTOMER_BLOCKED_ORDERS');
    expect(await ordersOfBlocked()).toBe(before);
  });

  it('WHEN a non-OWNER asks to override THEN it is refused with 403', async () => {
    await block('ALL');

    const response = await post(adminBearer, {
      overrideCustomerBlock: true,
      blockOverrideReason: 'Kulanz',
    }).expect(403);

    expect(response.body.code).toBe('CUSTOMER_BLOCK_OVERRIDE_FORBIDDEN');
  });

  it('WHEN an OWNER overrides with a reason THEN the order is created and audited', async () => {
    await block('ALL');

    const response = await post(ownerBearer, {
      overrideCustomerBlock: true,
      blockOverrideReason: 'Kulanz',
    }).expect(201);

    const audit = await prisma.auditLog.findFirst({
      where: { tenant_id: tenant.tenantId, entity_id: response.body.id },
    });
    expect(audit?.entity_type).toBe('SalesOrder');
  });

  it('WHEN an existing order is moved to a fully blocked customer THEN it is rejected', async () => {
    await block('ALL');
    const order = await post(adminBearer, {}, freeCustomerId).expect(201);

    const response = await request(app.getHttpServer())
      .patch(`/api/sales-orders/${order.body.id}`)
      .set('Authorization', adminBearer)
      .send({ customer_id: customerId })
      .expect(400);

    expect(response.body.code).toBe('CUSTOMER_BLOCKED_ORDERS');
  });

  it('WHEN the customer is blocked for invoicing only THEN the order and its invoice draft are still created', async () => {
    await block('INVOICING');

    const order = await post(adminBearer).expect(201);

    await request(app.getHttpServer())
      .post(`/api/sales-orders/${order.body.id}/create-invoice`)
      .set('Authorization', adminBearer)
      .expect(201);
  });
});
