import type { INestApplication } from '@nestjs/common';
import { TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { bootstrapE2eApp, createE2eTenant } from './helpers/e2e-suite.js';
import { createRoleBearer } from './helpers/role-session.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  createTenantAwarePrisma,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';

describe('Tenant setup status (AUT-3229, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  const originalWriterFlag = process.env.INVOICE_BRANDING_WRITER_ENABLED;

  beforeAll(async () => {
    process.env.INVOICE_BRANDING_WRITER_ENABLED = 'true';
    ({ app, basePrisma } = await bootstrapE2eApp());
  });

  afterAll(async () => {
    if (originalWriterFlag === undefined)
      delete process.env.INVOICE_BRANDING_WRITER_ENABLED;
    else process.env.INVOICE_BRANDING_WRITER_ENABLED = originalWriterFlag;
    await teardownTestApp(app, basePrisma);
  });

  const api = () => request(app.getHttpServer());
  const getStatus = (bearer: string) =>
    api().get('/api/tenant-setup/status').set('Authorization', bearer);

  /** A tenant with workstation and complete seller data; only the normal tax rate is mapped. */
  async function createPartlySetUpTenant() {
    const { tenantId, prisma, authToken } = await createE2eTenant(
      app,
      basePrisma,
    );
    const siteId = await resolveTestMainSiteId(prisma, tenantId);
    await prisma.bay.create({
      data: { tenant_id: tenantId, site_id: siteId, name: 'Bühne 1' },
    });
    const { profile } = await seedReadySellerAndAccountingProfile(
      prisma,
      tenantId,
    );
    const bearer = `Bearer ${authToken}`;
    return { tenantId, prisma, siteId, profileId: profile.id, bearer };
  }

  type PartlySetUp = Awaited<ReturnType<typeof createPartlySetUpTenant>>;

  async function mapEveryAustrianRate({ prisma, profileId }: PartlySetUp) {
    const rule = (key: string, taxRate: string, taxMode = 'STANDARD') => ({
      sourceCategoryKey: key,
      sourceCategoryLabel: key,
      revenueAccount: '4000',
      taxMode,
      taxRate,
      taxTreatment: 'automatic',
      buKey: null,
    });
    await prisma.legalEntityAccountingProfile.update({
      where: { id: profileId },
      data: {
        mapping_rules: [
          ...['labor', 'manual_line'].flatMap((key) =>
            ['20.00', '13.00', '10.00', '0.00'].map((rate) => rule(key, rate)),
          ),
          rule('vehicle_margin', '0.00', 'MARGIN_SCHEME'),
        ],
      },
    });
  }

  /** A confirmed sales order with one stocked part at 13 %. */
  async function confirmOrderAt13Percent(setup: PartlySetUp) {
    const { tenantId, prisma, siteId, bearer } = setup;
    const customer = await seedInvoiceReadyCustomer(prisma, tenantId);
    const item = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `SETUP-${Date.now()}`,
        name: 'Ölfilter',
        cost_price: 10,
        retail_price: 100,
      },
    });
    const location = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        code: `LOC-${Date.now()}`,
        name: 'Lager',
        type: 'warehouse',
        site_id: siteId,
      },
    });
    await prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        catalog_item_id: item.id,
        site_id: siteId,
        location_id: location.id,
        quantity_on_hand: 10,
      },
    });
    const order = await api()
      .post('/api/sales-orders')
      .set('Authorization', bearer)
      .send({
        customer_id: customer.id,
        items: [
          {
            catalog_item_id: item.id,
            description: 'Ölfilter',
            quantity: 1,
            unit_price: 100,
            tax_rate: 13,
          },
        ],
      })
      .expect(201);
    await api()
      .patch(`/api/sales-orders/${order.body.id}`)
      .set('Authorization', bearer)
      .send({ status: 'CONFIRMED' })
      .expect(200);
    return order.body.id as string;
  }


  it('starts a new tenant with only site and team done', async () => {
    const { authToken } = await createE2eTenant(app, basePrisma);
    const fresh = await getStatus(`Bearer ${authToken}`).expect(200);
    expect(fresh.body.steps).toEqual({
      company: false,
      site: true,
      team: true,
      workstations: false,
      accounting: false,
      firstOrder: false,
      firstInvoice: false,
    });
  });

  it('keeps accounting open while a 13 % line could not be issued', async () => {
    const { bearer } = await createPartlySetUpTenant();
    const partly = await getStatus(bearer).expect(200);
    expect(partly.body.steps).toMatchObject({
      company: true,
      accounting: false,
    });
    expect(partly.body.unmappedTaxRates).toEqual(['13.00', '10.00', '0.00']);
  });

  it('turns 7/7 once the first invoice really issues, and only for that tenant', async () => {
    const setup = await createPartlySetUpTenant();
    const other = await createE2eTenant(app, basePrisma);
    await mapEveryAustrianRate(setup);
    const orderId = await confirmOrderAt13Percent(setup);

    const ready = await getStatus(setup.bearer).expect(200);
    expect(ready.body).toMatchObject({
      doneCount: 6,
      nextStep: 'firstInvoice',
    });

    const draft = await api()
      .post(`/api/sales-orders/${orderId}/create-invoice`)
      .set('Authorization', setup.bearer)
      .expect(201);
    await api()
      .put(`/api/sales/invoices/${draft.body.id}/finalize`)
      .set('Authorization', setup.bearer)
      .expect(200);

    const done = await getStatus(setup.bearer).expect(200);
    expect(done.body).toMatchObject({ doneCount: 7, totalCount: 7 });

    const untouched = await getStatus(`Bearer ${other.authToken}`).expect(200);
    expect(untouched.body.steps).toMatchObject({
      company: false,
      workstations: false,
      firstOrder: false,
      firstInvoice: false,
    });
  });

  it('is limited to OWNER and ADMIN', async () => {
    const tenant = await createTestTenant(basePrisma, 'setup-roles');
    const siteId = await resolveTestMainSiteId(
      createTenantAwarePrisma(basePrisma, tenant.tenantId),
      tenant.tenantId,
    );
    const bearer = (role: TenantMemberRole) =>
      createRoleBearer(app, basePrisma, tenant, siteId, role);

    for (const role of ['SALES', 'TECH', 'ACCOUNTING'] as const) {
      await getStatus(`Bearer ${await bearer(role)}`).expect(403);
    }
    await getStatus(`Bearer ${await bearer('OWNER')}`).expect(200);
  });
});
