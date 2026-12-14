import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { installInMemoryInvoicePdfStorage } from '../src/e2e-fullstack/in-memory-invoice-pdf-storage.js';
import { seedDemoWorkshopDocumentBranding } from '../src/prisma/fixtures/demo-legal-entity-branding.fixture.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createE2eApp,
  createE2eTenant,
  deleteDocumentBrandRows,
} from './helpers/e2e-suite.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { cleanupTestTenantGraph } from './tenant-test-utils.js';

/**
 * AUT-2294: the UI-Audit seed confirms the bundled demo logo as branding. The in-memory PDF storage
 * must let that bucket through, otherwise the frozen logo hash mismatches and every PDF ends in
 * 422 BRAND_RENDER_INPUT_UNAVAILABLE.
 */
describe('PDFs with the bundled demo branding of the UI-Audit seed (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let authToken: string;
  let customerId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    installInMemoryInvoicePdfStorage(app, { mockRenderer: true });
    basePrisma = app.get(PrismaService);
    ({ tenantId, prisma, authToken } = await createE2eTenant(
      app,
      basePrisma,
      'aut2294',
    ));

    await seedReadySellerAndAccountingProfile(basePrisma, tenantId);
    customerId = (await seedInvoiceReadyCustomer(basePrisma, tenantId)).id;
    const legalEntity = await prisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    await seedDemoWorkshopDocumentBranding(prisma, tenantId, legalEntity.id);
  });

  afterAll(async () => {
    // invoice_brand_asset_references point at invoices, so they go first.
    await deleteDocumentBrandRows(basePrisma, prisma, tenantId);
    await prisma.creditNoteItem.deleteMany();
    await prisma.creditNote.deleteMany();
    await prisma.creditNoteSequence.deleteMany();
    await prisma.invoiceItem.deleteMany();
    await prisma.invoice.deleteMany();
    await prisma.invoiceSequence.deleteMany();
    await prisma.salesOrderItem.deleteMany();
    await prisma.salesOrder.deleteMany();
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app, basePrisma);
  });

  async function issueInvoice(): Promise<string> {
    const order = await request(app.getHttpServer())
      .post('/api/sales-orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customer_id: customerId,
        items: [
          {
            description: 'Service',
            quantity: 1,
            unit_price: 100,
            tax_rate: 20,
          },
        ],
      })
      .expect(201);
    const invoice = await request(app.getHttpServer())
      .post(`/api/sales-orders/${order.body.id}/create-invoice`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);
    await request(app.getHttpServer())
      .put(`/api/sales/invoices/${invoice.body.id}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    return invoice.body.id;
  }

  it('creates an invoice PDF for a newly issued invoice', async () => {
    const invoiceId = await issueInvoice();

    const res = await request(app.getHttpServer())
      .post(`/api/invoices/${invoiceId}/pdf`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);

    expect(res.body.code).not.toBe('BRAND_RENDER_INPUT_UNAVAILABLE');
    await request(app.getHttpServer())
      .get(`/api/invoices/${invoiceId}/pdf`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200)
      .expect('Content-Type', /application\/pdf/);
  });

  it('generates the credit note PDF automatically on finalize', async () => {
    const invoiceId = await issueInvoice();
    const invoice = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoiceId },
      select: { date: true },
    });
    const draft = await request(app.getHttpServer())
      .post(`/api/invoices/${invoiceId}/credit-notes`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        date: invoice.date.toISOString().slice(0, 10),
        reason: 'Customer return',
        mode: 'FULL',
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/credit-notes/${draft.body.id}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ expectedVersion: 1, idempotencyKey: 'aut2294-cn' })
      .expect(201);

    const stored = await prisma.creditNote.findUniqueOrThrow({
      where: { id: draft.body.id },
      select: { pdf_generated_at: true, pdf_generation_error: true },
    });
    expect(stored.pdf_generation_error).toBeNull();
    expect(stored.pdf_generated_at).not.toBeNull();
    await request(app.getHttpServer())
      .get(`/api/credit-notes/${draft.body.id}/pdf`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200)
      .expect('Content-Type', /application\/pdf/);
  });
});
