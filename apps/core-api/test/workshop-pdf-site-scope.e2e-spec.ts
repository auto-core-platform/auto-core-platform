import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** S4: the job card PDF belongs to the site of its order; the real service answers here. */
describe('Workshop order PDF of another site (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let token: string;
  let ownOrderId: string;
  let foreignOrderId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'pdf-site-scope');
    tenantId = tenant.tenantId;
    token = createTestAuthToken(app.get(AuthService), tenant);
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    const mainId = await resolveTestMainSiteId(basePrisma, tenantId);
    const main = await prisma.site.findFirstOrThrow({ where: { id: mainId } });
    const other = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: main.legal_entity_id,
        code: 'PDF-2',
        name: 'Second site',
      },
    });
    const customer = await prisma.customer.create({
      data: { tenant_id: tenantId, first_name: 'Max', last_name: 'Muster' },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customer.id,
        vin: `VINPDF${Date.now()}`,
        make: 'VW',
        model: 'Golf',
        year: 2022,
      },
    });
    const order = async (number: string, siteId: string) =>
      (
        await prisma.workshopOrder.create({
          data: {
            tenant_id: tenantId,
            site_id: siteId,
            order_number: number,
            customer_id: customer.id,
            vehicle_id: vehicle.id,
          },
        })
      ).id;
    ownOrderId = await order('WO-PDF-OWN', main.id);
    foreignOrderId = await order('WO-PDF-FOREIGN', other.id);
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app, basePrisma);
  });

  const pdf = (method: 'get' | 'post', orderId: string) =>
    request(app.getHttpServer())
      [method](`/api/workshop/orders/${orderId}/pdf`)
      .set('Authorization', `Bearer ${token}`);

  it('answers 404 for generate and download, and generates nothing', async () => {
    for (const method of ['post', 'get'] as const) {
      const refused = await pdf(method, foreignOrderId).expect(404);
      expect(refused.body.message).toBe('Workshop order not found');
    }
    expect(
      await prisma.workshopOrder.findFirstOrThrow({
        where: { id: foreignOrderId },
      }),
    ).toMatchObject({ pdf_storage_key: null, pdf_generated_at: null });

    // An order of the caller's site passes the filter; only its PDF is missing.
    const own = await pdf('get', ownOrderId).expect(404);
    expect(own.body.code).toBe('WORKSHOP_PDF_NOT_GENERATED');
  });
});
