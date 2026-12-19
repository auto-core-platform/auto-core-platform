import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';

import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('GET /purchase-orders/:id not found (e2e, AUT-2618)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let auth: { Authorization: string };
  let otherAuth: { Authorization: string };
  let orderId: string;
  let otherSiteOrderId: string;

  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get<PrismaService>(PrismaService);
    const tenant = await createTestTenant(basePrisma);
    const other = await createTestTenant(basePrisma);
    tenantId = tenant.tenantId;
    otherTenantId = other.tenantId;
    auth = {
      Authorization: `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`,
    };
    otherAuth = {
      Authorization: `Bearer ${createTestAuthToken(app.get(AuthService), other)}`,
    };
    const prisma = createTenantAwarePrisma(basePrisma, tenantId);
    const vendor = await prisma.vendor.create({
      data: {
        tenant_id: tenantId,
        name: 'NotFound Vendor',
        email: 'nf@vendor.test',
        account_number: 'NF001',
      },
    });
    const part = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: 'NF-1',
        name: 'Filter',
        cost_price: 5,
        retail_price: 10,
      },
    });
    const created = await api()
      .post('/api/purchase-orders')
      .set(auth)
      .send({
        vendorId: vendor.id,
        items: [{ catalogItemId: part.id, quantity: 1, unitCost: 5 }],
      })
      .expect(201);
    orderId = created.body.id;

    // A second site of the same tenant without a membership for the caller.
    const mainSiteId = await resolveTestMainSiteId(prisma, tenantId);
    const mainSite = await prisma.site.findFirstOrThrow({
      where: { id: mainSiteId, tenant_id: tenantId },
      select: { legal_entity_id: true },
    });
    const otherSite = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: mainSite.legal_entity_id,
        code: 'BRANCH-2',
        name: 'Branch 2',
        is_active: true,
      },
    });
    otherSiteOrderId = (
      await prisma.purchaseOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: otherSite.id,
          vendor_id: vendor.id,
          order_number: 'PO-NF-OTHER-SITE',
        },
      })
    ).id;
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(basePrisma, tenantId);
    if (otherTenantId) await cleanupTestTenantGraph(basePrisma, otherTenantId);
    await teardownTestApp(app, basePrisma);
  });

  it.each([
    ['unknown UUID', '00000000-0000-4000-8000-000000000000'],
    ['not a UUID', 'not-a-uuid'],
  ])(
    'answers %s with 404 PURCHASE_ORDER_NOT_FOUND and no raw ID',
    async (_n, id) => {
      const res = await api()
        .get(`/api/purchase-orders/${id}`)
        .set(auth)
        .expect(404);
      expect(res.body.code).toBe('PURCHASE_ORDER_NOT_FOUND');
      expect(JSON.stringify(res.body)).not.toContain(id);
    },
  );

  it('answers an order of another site with 404 PURCHASE_ORDER_NOT_FOUND', async () => {
    const res = await api()
      .get(`/api/purchase-orders/${otherSiteOrderId}`)
      .set(auth)
      .expect(404);
    expect(res.body.code).toBe('PURCHASE_ORDER_NOT_FOUND');
    expect(JSON.stringify(res.body)).not.toContain(otherSiteOrderId);
  });

  it('answers an order of another tenant with 404 PURCHASE_ORDER_NOT_FOUND', async () => {
    const res = await api()
      .get(`/api/purchase-orders/${orderId}`)
      .set(otherAuth)
      .expect(404);
    expect(res.body.code).toBe('PURCHASE_ORDER_NOT_FOUND');
  });

  it('still returns an existing order with its body and keeps the sub-routes', async () => {
    const res = await api()
      .get(`/api/purchase-orders/${orderId}`)
      .set(auth)
      .expect(200);
    expect(res.body.id).toBe(orderId);
    expect(res.body.items).toHaveLength(1);
    await api()
      .get(`/api/purchase-orders/${orderId}/items`)
      .set(auth)
      .expect(200);
  });
});
