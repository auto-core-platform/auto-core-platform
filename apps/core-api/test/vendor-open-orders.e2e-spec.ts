import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

/** AUT-1842: open orders of a vendor, site-scoped and independent of completed ones. */
describe('Vendor open orders (AUT-1842 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let auth: string;
  let vendorId: string;

  const openOrders = (query = '') =>
    request(app.getHttpServer())
      .get(`/api/vendors/${vendorId}/open-orders${query}`)
      .set('Authorization', auth);

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'aut1842');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    auth = `Bearer ${createTestTenantToken()}`;

    const mainSiteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);
    const mainSite = await prisma.site.findFirstOrThrow({
      where: { id: mainSiteId },
      select: { legal_entity_id: true },
    });
    // The caller has no membership on this second site.
    const otherSite = await prisma.site.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: mainSite.legal_entity_id,
        code: 'OTHER',
        name: 'Other Branch',
        timezone: 'Europe/Vienna',
        holiday_country_iso: 'AT',
        is_active: true,
      },
    });
    vendorId = (
      await prisma.vendor.create({
        data: {
          tenant_id: tenant.tenantId,
          name: 'Open Orders Vendor',
          email: `open-orders-${Date.now()}@example.com`,
          account_number: 'OO1',
        },
      })
    ).id;
    const make = (
      n: number,
      status: 'SENT' | 'COMPLETED',
      siteId: string,
      createdAt?: Date,
    ) =>
      prisma.purchaseOrder.create({
        data: {
          tenant_id: tenant.tenantId,
          vendor_id: vendorId,
          site_id: siteId,
          status,
          order_number: `PO-AUT1842-${n}`,
          ...(createdAt ? { createdAt } : {}),
        },
      });
    for (let n = 1; n <= 21; n++) await make(n, 'COMPLETED', mainSiteId);
    // The open orders are older than all 21 completed ones.
    const longAgo = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000);
    await make(100, 'SENT', mainSiteId, longAgo);
    await make(200, 'SENT', otherSite.id, longAgo);
  });

  function createTestTenantToken() {
    return createTestAuthToken(app.get(AuthService), tenant);
  }

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app);
  });

  it('shows the open order although 21 newer orders are completed, and hides other sites', async () => {
    const res = await openOrders().expect(200);
    const body = res.body as {
      data: Array<{ order_number: string; site: { name: string } | null }>;
      meta: { totalCount: number };
    };
    expect(body.data.map((o) => o.order_number)).toEqual(['PO-AUT1842-100']);
    expect(body.data[0].site).toEqual(
      expect.objectContaining({ name: expect.any(String) }),
    );
    expect(body.meta.totalCount).toBe(1);
  });

  it('never widens to a site without membership, even when requested', async () => {
    const other = await prisma.site.findFirstOrThrow({
      where: { code: 'OTHER' },
      select: { id: true },
    });
    const res = await openOrders(`?siteId=${other.id}`).expect(200);
    const body = res.body as { data: unknown[]; meta: { totalCount: number } };
    expect(body.data).toEqual([]);
    expect(body.meta.totalCount).toBe(0);
  });

  it('answers 404 for a vendor of no tenant', async () => {
    await request(app.getHttpServer())
      .get('/api/vendors/00000000-0000-0000-0000-000000000000/open-orders')
      .set('Authorization', auth)
      .expect(404);
  });
});
