import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createSalesInvoiceSuite,
  disposeSalesInvoiceSuite,
} from './helpers/sales-invoice-suite.js';
import { createMemberBearer } from './tenant-test-utils.js';

/** AUT-2424: edit, finalize and issue of an invoice draft are scoped to the caller's locations. */
describe('Invoice draft location scope (AUT-2424, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let authToken: string;
  let customerId: string;
  let catalogItemId: string;
  let draftId: string;
  let otherSiteBearer: string;

  beforeAll(async () => {
    ({
      app,
      basePrisma,
      prisma,
      tenantId,
      authToken,
      customerId,
      catalogItemId,
    } = await createSalesInvoiceSuite());

    const order = await request(app.getHttpServer())
      .post('/api/sales-orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customer_id: customerId,
        items: [
          {
            catalog_item_id: catalogItemId,
            description: 'Location scope item',
            quantity: 1,
            unit_price: 100,
            tax_rate: 20,
          },
        ],
      })
      .expect(201);
    await prisma.salesOrder.updateMany({
      where: { id: order.body.id },
      data: { status: 'CONFIRMED' },
    });
    const draft = await request(app.getHttpServer())
      .post(`/api/sales-orders/${order.body.id}/create-invoice`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);
    draftId = draft.body.id;

    // A second location B and a user who is a member of B only.
    const legalEntity = await prisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    const siteB = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: legalEntity.id,
        code: `LS${Date.now() % 100000}`,
        name: 'Scope site B',
        timezone: 'Europe/Vienna',
        slot_minutes: 30,
        holiday_country_iso: 'AT',
        is_active: true,
      },
    });
    otherSiteBearer = await createMemberBearer(
      prisma,
      app.get(AuthService),
      {
        tenantId,
        firebaseUid: 'unused',
        email: 'unused@example.com',
        role: 'ADMIN',
      },
      'ADMIN',
    );
    const user = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: `e2e-admin-${tenantId}` },
      select: { id: true },
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenantId,
        user_id: user.id,
        site_id: siteB.id,
        is_active: true,
      },
    });
  });

  afterAll(async () => {
    await disposeSalesInvoiceSuite({ app, basePrisma, prisma, tenantId });
  });

  async function expectDraftUntouched(run: () => Promise<unknown>) {
    const before = await prisma.invoice.findFirstOrThrow({
      where: { id: draftId },
    });
    expect(before.status).toBe('DRAFT');
    expect(before.site_id).not.toBeNull();
    const sequencesBefore = await prisma.invoiceSequence.findMany();

    await run();

    const after = await prisma.invoice.findFirstOrThrow({
      where: { id: draftId },
      include: { items: true },
    });
    expect(after.status).toBe('DRAFT');
    expect(after.invoice_number).toBe(before.invoice_number);
    expect(after.total_gross.toString()).toBe(before.total_gross.toString());
    expect(after.items.map((item) => item.description)).not.toContain(
      'Tampered',
    );
    expect(await prisma.invoiceSequence.findMany()).toEqual(sequencesBefore);
  }

  it('returns 404 on edit of a draft of another location and changes nothing', async () => {
    await expectDraftUntouched(() =>
      request(app.getHttpServer())
        .patch(`/api/sales/invoices/${draftId}`)
        .set('Authorization', otherSiteBearer)
        .send({
          customerId,
          items: [
            {
              catalogItemId,
              description: 'Tampered',
              quantity: 1,
              unitPrice: 1,
              taxRate: 20,
            },
          ],
        })
        .expect(404),
    );
  });

  it('returns 404 on sales finalize of a draft of another location and uses no number', async () => {
    await expectDraftUntouched(() =>
      request(app.getHttpServer())
        .put(`/api/sales/invoices/${draftId}/finalize`)
        .set('Authorization', otherSiteBearer)
        .send({})
        .expect(404),
    );
  });

  it('returns 404 on issue of a draft of another location and uses no number', async () => {
    await expectDraftUntouched(() =>
      request(app.getHttpServer())
        .patch(`/api/invoices/${draftId}/issue`)
        .set('Authorization', otherSiteBearer)
        .send({})
        .expect(404),
    );
  });
});
