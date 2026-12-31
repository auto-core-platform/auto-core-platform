import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp, createE2eTenant } from './helpers/e2e-suite.js';
import { cleanupTestTenantGraph } from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const OTHER_COMPANY = 'PURCHASE_INVOICE_RECEIPT_OF_OTHER_COMPANY';

type Receipt = { purchaseOrderItemId: string; siteName: string | null };

/** AUT-4592: one tenant, two companies, one supplier. */
describe('PurchaseInvoice company of receipts (AUT-4592 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let token: string;
  let vendorId: string;
  let companyA: string;
  let companyB: string;
  let itemA1: string;
  let itemA2: string;
  let itemB: string;
  let itemNoSite: string;
  const today = new Date().toISOString().slice(0, 10);

  async function createSite(legalEntityId: string, code: string) {
    const site = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        code,
        name: `Site ${code}`,
        timezone: 'Europe/Vienna',
        slot_minutes: 30,
        holiday_country_iso: 'AT',
        is_active: true,
      },
    });
    // A company is only open to members of one of its sites.
    const member = await prisma.tenantMember.findFirstOrThrow({
      where: { tenant_id: tenantId, role: 'ADMIN', is_active: true },
    });
    await prisma.siteMembership.create({
      data: { tenant_id: tenantId, user_id: member.user_id, site_id: site.id },
    });
    return site.id;
  }

  async function createReceivedItem(
    number: string,
    siteId: string | null,
    catalogItemId: string,
  ) {
    const order = await prisma.purchaseOrder.create({
      data: {
        tenant_id: tenantId,
        vendor_id: vendorId,
        site_id: siteId,
        order_number: number,
        status: 'COMPLETED',
        items: {
          create: {
            tenant_id: tenantId,
            catalog_item_id: catalogItemId,
            quantity: 5,
            quantity_received: 5,
            unit_cost: 10,
          },
        },
      },
      include: { items: true },
    });
    return order.items[0].id;
  }

  const api = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${token}` });

  async function offered(query: Record<string, string>) {
    const response = await api()
      .get(`/api/vendors/${vendorId}/unbilled-receipts`)
      .query(query)
      .set(auth())
      .expect(200);
    return response.body as Receipt[];
  }

  const ids = (receipts: Receipt[]) =>
    receipts.map((r) => r.purchaseOrderItemId).sort();

  const billBody = (number: string, company: string, itemId: string) => ({
    vendorId,
    legalEntityId: company,
    vendorInvoiceNumber: number,
    invoiceDate: today,
    dueDate: today,
    items: [
      {
        purchaseOrderItemId: itemId,
        description: 'Part',
        quantity: 1,
        unitPrice: 10,
      },
    ],
  });

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const tenant = await createE2eTenant(app, basePrisma);
    ({ tenantId, prisma, authToken: token } = tenant);

    const main = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId, code: 'MAIN' },
    });
    companyA = main.legal_entity_id;
    const other = await prisma.legalEntity.create({
      data: {
        tenant_id: tenantId,
        name: 'Second Company GmbH',
        country_iso: 'AT',
        is_active: true,
      },
    });
    companyB = other.id;
    const siteA2 = await createSite(companyA, 'A2');
    const siteB = await createSite(companyB, 'B1');

    const vendor = await prisma.vendor.create({
      data: { tenant_id: tenantId, name: 'Shared Vendor' },
    });
    vendorId = vendor.id;
    const part = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `AUT4592-${Date.now()}`,
        name: 'Shared Part',
        cost_price: 10,
        retail_price: 20,
      },
    });
    itemA1 = await createReceivedItem('PO-A1', main.id, part.id);
    itemA2 = await createReceivedItem('PO-A2', siteA2, part.id);
    itemB = await createReceivedItem('PO-B1', siteB, part.id);
    itemNoSite = await createReceivedItem('PO-OLD', null, part.id);
  });

  afterAll(async () => {
    await prisma.purchaseInvoiceLine.deleteMany();
    await prisma.purchaseInvoice.deleteMany();
    await prisma.purchaseOrderItem.deleteMany();
    await prisma.purchaseOrder.deleteMany();
    await prisma.catalogItem.deleteMany();
    await prisma.vendor.deleteMany();
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app, basePrisma);
  });

  it('WHEN two companies share a supplier THEN each bill sees only its own receipts, of both its sites, and old orders', async () => {
    const forA = await offered({ legalEntityId: companyA });
    expect(ids(forA)).toEqual([itemA1, itemA2, itemNoSite].sort());
    expect(forA.find((r) => r.purchaseOrderItemId === itemA2)?.siteName).toBe(
      'Site A2',
    );
    expect(
      forA.find((r) => r.purchaseOrderItemId === itemNoSite)?.siteName,
    ).toBeNull();
    expect(ids(await offered({ legalEntityId: companyB }))).toEqual(
      [itemB, itemNoSite].sort(),
    );
    // Without a company the one a new bill would get (active site) applies.
    expect(ids(await offered({}))).toEqual(ids(forA));
  });

  it('WHEN a bill takes a receipt of the other company THEN saving is refused with its own code', async () => {
    const refused = await api()
      .post('/api/purchase-invoices')
      .set(auth())
      .send(billBody('RE-4592-X', companyA, itemB))
      .expect(422);
    expect(refused.body.code).toBe(OTHER_COMPANY);
    expect(refused.body.lines).toBe('Shared Part (PO-B1)');
    expect(
      await prisma.purchaseInvoice.count({
        where: { vendor_invoice_number: 'RE-4592-X' },
      }),
    ).toBe(0);

    const draft = await api()
      .post('/api/purchase-invoices')
      .set(auth())
      .send(billBody('RE-4592-A', companyA, itemA1))
      .expect(201);
    const update = await api()
      .patch(`/api/purchase-invoices/${draft.body.id}`)
      .set(auth())
      .send(billBody('RE-4592-A', companyA, itemB))
      .expect(422);
    expect(update.body.code).toBe(OTHER_COMPANY);
  });

  it('WHEN the company of a draft changes or a mixed draft is posted THEN the lines are named and refused', async () => {
    const draft = await api()
      .post('/api/purchase-invoices')
      .set(auth())
      .send(billBody('RE-4592-C', companyA, itemA2))
      .expect(201);
    const change = await api()
      .patch(`/api/purchase-invoices/${draft.body.id}/legal-entity`)
      .set(auth())
      .send({ legalEntityId: companyB })
      .expect(422);
    expect(change.body.code).toBe(OTHER_COMPANY);
    expect(change.body.lines).toBe('Shared Part (PO-A2)');

    // A draft mixed before this rule: written past the API.
    await prisma.purchaseInvoice.updateMany({
      where: { id: draft.body.id },
      data: { legal_entity_id: companyB },
    });
    const post = await api()
      .patch(`/api/purchase-invoices/${draft.body.id}/post`)
      .set(auth())
      .send({})
      .expect(422);
    expect(post.body.code).toBe(OTHER_COMPANY);
    const stored = await prisma.purchaseInvoice.findFirstOrThrow({
      where: { id: draft.body.id },
    });
    expect(stored.status).toBe('DRAFT');
  });
});
