import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createSalesInvoiceSuite,
  disposeSalesInvoiceSuite,
} from './helpers/sales-invoice-suite.js';
import { mintListScopeContext } from './helpers/list-scope-context.js';
import { createMemberBearer } from './tenant-test-utils.js';

/**
 * AUT-2424: edit, finalize and issue of an invoice draft are scoped to the caller's locations.
 * AUT-2547: list, count, detail and PDF read only the invoices of the caller's sites; the tenant-wide
 * view is the permission `invoice.read.all_sites` (OWNER, ADMIN, ACCOUNTING), not a site membership.
 */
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
  let siteAId: string;
  let siteBInvoiceId: string;
  let salesSiteABearer: string;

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
    siteAId = (
      await prisma.invoice.findFirstOrThrow({
        where: { id: draftId },
        select: { site_id: true },
      })
    ).site_id!;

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

    // AUT-2547: an invoice of site B and a SALES user who is a member of site A only.
    siteBInvoiceId = (
      await prisma.invoice.create({
        data: {
          tenant_id: tenantId,
          site_id: siteB.id,
          customer_id: customerId,
          invoice_number: 'SCOPE-B-1',
          status: 'FINALIZED',
          date: new Date(),
          due_date: new Date(),
          total_net: 100,
          total_tax: 20,
          total_gross: 120,
        },
        select: { id: true },
      })
    ).id;
    salesSiteABearer = await createMemberBearer(
      prisma,
      app.get(AuthService),
      {
        tenantId,
        firebaseUid: 'unused',
        email: 'unused@example.com',
        role: 'SALES',
      },
      'SALES',
    );
    const salesUser = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: `e2e-sales-${tenantId}` },
      select: { id: true },
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenantId,
        user_id: salesUser.id,
        site_id: siteAId,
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
  it('returns 404 on regenerate of a draft of another location', async () => {
    // Without the site filter this draft of a sales order answers 400 (no workshop order).
    await expectDraftUntouched(() =>
      request(app.getHttpServer())
        .patch(`/api/invoices/${draftId}/regenerate`)
        .set('Authorization', otherSiteBearer)
        .send({})
        .expect(404),
    );
  });

  it('returns 404 on discard of a draft of another location and keeps it', async () => {
    await expectDraftUntouched(() =>
      request(app.getHttpServer())
        .delete(`/api/invoices/${draftId}`)
        .set('Authorization', otherSiteBearer)
        .expect(404),
    );
  });

  describe('invoice reads by site (AUT-2547)', () => {
    const asBearer = (token: string) =>
      token.startsWith('Bearer ') ? token : `Bearer ${token}`;

    function get(path: string, bearer: string, query: object = {}) {
      return request(app.getHttpServer())
        .get(path)
        .query(query)
        .set('Authorization', asBearer(bearer));
    }

    async function cursorList(bearer: string) {
      const context = await mintListScopeContext(
        app,
        asBearer(bearer).replace('Bearer ', ''),
      );
      return get('/api/sales/invoices', bearer, {
        pagination: 'cursor',
        limit: '100',
      })
        .set(SCOPE_CONTEXT_HEADER, context.scopeContext)
        .expect(200);
    }

    async function cappedCount(bearer: string) {
      const context = await mintListScopeContext(
        app,
        asBearer(bearer).replace('Bearer ', ''),
      );
      return get('/api/sales/invoices/capped-count', bearer)
        .set(SCOPE_CONTEXT_HEADER, context.scopeContext)
        .expect(200);
    }

    it('lists only the invoices of site A for a user who is a member of site A only', async () => {
      const plain = await get('/api/sales/invoices', salesSiteABearer).expect(
        200,
      );
      const cursor = await cursorList(salesSiteABearer);
      const count = await cappedCount(salesSiteABearer);

      const plainIds = plain.body.map((row: { id: string }) => row.id);
      const cursorIds = cursor.body.data.map((row: { id: string }) => row.id);
      expect(plainIds).toContain(draftId);
      expect(plainIds).not.toContain(siteBInvoiceId);
      expect(cursorIds).toContain(draftId);
      expect(cursorIds).not.toContain(siteBInvoiceId);
      expect(count.body.count).toBe(
        await prisma.invoice.count({
          where: { tenant_id: tenantId, site_id: siteAId },
        }),
      );
    });

    it('aggregates only the invoices of the caller sites (AUT-2850)', async () => {
      async function aggregateCount(token: string) {
        const context = await mintListScopeContext(
          app,
          asBearer(token).replace('Bearer ', ''),
        );
        const res = await get('/api/sales/invoices/aggregate', token)
          .set(SCOPE_CONTEXT_HEADER, context.scopeContext)
          .expect(200);
        return res.body.count as number;
      }

      expect(await aggregateCount(salesSiteABearer)).toBe(
        await prisma.invoice.count({
          where: { tenant_id: tenantId, site_id: siteAId },
        }),
      );
      expect(await aggregateCount(authToken)).toBe(
        await prisma.invoice.count({ where: { tenant_id: tenantId } }),
      );
    });

    it('returns 404 for the detail and the PDF of an invoice of another site', async () => {
      await get(
        `/api/sales/invoices/${siteBInvoiceId}`,
        salesSiteABearer,
      ).expect(404);
      // Only the site filter answers "Invoice not found"; a missing PDF answers "not generated yet".
      const pdf = await get(
        `/api/invoices/${siteBInvoiceId}/pdf`,
        salesSiteABearer,
      ).expect(404);
      expect(pdf.body.message).toBe('Invoice not found');
      await get(`/api/sales/invoices/${draftId}`, salesSiteABearer).expect(200);
    });

    it('returns the same 404 for an unknown invoice id, so the existence stays hidden', async () => {
      const unknown = await get(
        '/api/sales/invoices/00000000-0000-4000-8000-000000000000',
        salesSiteABearer,
      ).expect(404);
      const foreign = await get(
        `/api/sales/invoices/${siteBInvoiceId}`,
        salesSiteABearer,
      ).expect(404);

      expect(foreign.body.message.replace(siteBInvoiceId, '')).toBe(
        unknown.body.message.replace(
          '00000000-0000-4000-8000-000000000000',
          '',
        ),
      );
    });

    it('keeps receivables export.csv of a site-B user free of site A invoices', async () => {
      await prisma.invoice.create({
        data: {
          tenant_id: tenantId,
          site_id: siteAId,
          customer_id: customerId,
          invoice_number: 'SCOPE-A-1',
          status: 'ISSUED',
          date: new Date(),
          due_date: new Date(),
          total_net: 100,
          total_tax: 20,
          total_gross: 120,
        },
      });
      await prisma.invoice.update({
        where: { id: siteBInvoiceId },
        data: { status: 'ISSUED' },
      });

      const csv = await get(
        '/api/finance/receivables/export.csv',
        otherSiteBearer,
      ).expect(200);

      expect(csv.text).toContain('SCOPE-B-1');
      expect(csv.text).not.toContain('SCOPE-A-1');
    });

    it.each([
      ['ADMIN', () => authToken],
      ['ADMIN with a membership on site B only', () => otherSiteBearer],
    ])(
      'lets %s read the invoices of both sites in list, cursor list and detail',
      async (_label, bearer) => {
        const token = bearer();
        const plain = await get('/api/sales/invoices', token).expect(200);
        const cursor = await cursorList(token);

        const plainIds = plain.body.map((row: { id: string }) => row.id);
        const cursorIds = cursor.body.data.map((row: { id: string }) => row.id);
        expect(plainIds).toEqual(
          expect.arrayContaining([draftId, siteBInvoiceId]),
        );
        expect(cursorIds).toEqual(
          expect.arrayContaining([draftId, siteBInvoiceId]),
        );
        await get(`/api/sales/invoices/${siteBInvoiceId}`, token).expect(200);
        await get(`/api/sales/invoices/${draftId}`, token).expect(200);
      },
    );

    it.each(['OWNER', 'ACCOUNTING'] as const)(
      'lets %s without any site membership read the invoices of both sites',
      async (role) => {
        const token = await createMemberBearer(
          prisma,
          app.get(AuthService),
          {
            tenantId,
            firebaseUid: 'unused',
            email: 'unused@example.com',
            role,
          },
          role,
        );

        const plain = await get('/api/sales/invoices', token).expect(200);

        expect(plain.body.map((row: { id: string }) => row.id)).toEqual(
          expect.arrayContaining([draftId, siteBInvoiceId]),
        );
        await get(`/api/sales/invoices/${siteBInvoiceId}`, token).expect(200);
      },
    );
  });
});
