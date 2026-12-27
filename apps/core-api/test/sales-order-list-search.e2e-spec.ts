import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './helpers/firebase-auth-e2e-mocks.js';
import {
  cleanupTestTenantGraph,
  createSiteMemberBearer,
  createTenantAwarePrisma,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const ORDERS = '/api/sales-orders';
const ORDER_NUMBER = 'SO-2026-0001';

describe('Sales order list and global search (AUT-3365 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let bearer: string;
  let scopeContext: string;

  beforeAll(async () => {
    stubFirebaseAdminAuthForCustomClaimsE2e();
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'so-search');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    const tenantId = tenant.tenantId;
    const siteId = await resolveTestMainSiteId(prisma, tenantId);
    const mainSite = await prisma.site.findFirstOrThrow({
      where: { id: siteId, tenant_id: tenantId },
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

    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Johanna',
        last_name: 'Huber',
        type: 'PRIVATE',
        phone: '+43 664 1234567',
        phone_digits: '06641234567',
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customer.id,
        make: 'Skoda',
        model: 'Octavia',
        year: 2020,
        vin: 'TMBJJ7NE0L0000001',
        plate: 'W 4711 XY',
        plate_normalized: 'W4711XY',
      },
    });
    const part = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: 'BF-1234-A',
        name: 'Bremsbelag',
        retail_price: '40.00',
      },
    });
    await prisma.salesOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        order_number: ORDER_NUMBER,
        total_amount: '40.00',
        items: {
          create: {
            tenant_id: tenantId,
            catalog_item_id: part.id,
            description: 'Bremsbelagsatz vorne',
            quantity: '1',
            unit_price: '40.00',
            total: '40.00',
          },
        },
      },
    });
    // Same customer at another site: the list of the active site must not show it.
    await prisma.salesOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: otherSite.id,
        customer_id: customer.id,
        order_number: 'SO-2026-0002',
        total_amount: '0.00',
      },
    });

    bearer = await createSiteMemberBearer(
      basePrisma,
      app.get(AuthService),
      tenant,
      'SALES',
      siteId,
    );
    const handshake = await request(app.getHttpServer())
      .post('/api/auth/scope-context')
      .set('Authorization', bearer)
      .expect(200);
    scopeContext = handshake.body.scopeContext as string;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    await teardownTestApp(app);
  });

  async function listNumbers(search: string, mode: 'cursor' | 'offset') {
    const query =
      mode === 'cursor' ? { search, pagination: 'cursor' } : { search };
    const call = request(app.getHttpServer())
      .get(ORDERS)
      .query(query)
      .set('Authorization', bearer);
    if (mode === 'cursor') call.set(SCOPE_CONTEXT_HEADER, scopeContext);
    const response = await call.expect(200);
    return (response.body.data as { order_number: string }[]).map(
      (order) => order.order_number,
    );
  }

  it.each([
    ORDER_NUMBER,
    'Huber',
    'so2026',
    'Johanna',
    'Johanna Huber',
    '0664 1234567',
    'W 4711 XY',
    'w4711xy',
    'SO20260001',
    'so 2026 0001',
    'BF-1234-A',
    'bf1234a',
    'Bremsbelagsatz',
  ])(
    'WHEN the list is searched for "%s" THEN only the order of the active site is found',
    async (search) => {
      await expect(listNumbers(search, 'cursor')).resolves.toEqual([
        ORDER_NUMBER,
      ]);
      await expect(listNumbers(search, 'offset')).resolves.toEqual([
        ORDER_NUMBER,
      ]);
    },
  );

  it.each(['%', '_', 'Hubber'])(
    'WHEN the list is searched for "%s" THEN nothing is found',
    async (search) => {
      await expect(listNumbers(search, 'cursor')).resolves.toEqual([]);
      await expect(listNumbers(search, 'offset')).resolves.toEqual([]);
    },
  );

  async function globalSearch(q: string, type: string) {
    const response = await request(app.getHttpServer())
      .get('/api/search')
      .query({ q, types: type })
      .set('Authorization', bearer)
      .expect(200);
    return JSON.stringify(response.body);
  }

  it('WHEN "Hubber" is searched THEN the customer suggestion is Johanna Huber', async () => {
    await expect(globalSearch('Hubber', 'customer')).resolves.toContain(
      'Johanna Huber',
    );
  });

  it('WHEN the global search gets "SO20260001" THEN the sales order is found', async () => {
    await expect(globalSearch('SO20260001', 'sales_order')).resolves.toContain(
      ORDER_NUMBER,
    );
  });

  it('WHEN the global search gets "so 2026 0001" THEN the sales order is found', async () => {
    await expect(
      globalSearch('so 2026 0001', 'sales_order'),
    ).resolves.toContain(ORDER_NUMBER);
  });
});
