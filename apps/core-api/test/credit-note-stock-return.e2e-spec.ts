import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { TenantMemberRole } from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createTestAuthToken,
  createTestTenant,
  createTenantAwarePrisma,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import { cleanupE2eTenantGraph, teardownTestApp } from './test-lifecycle.js';

/** AUT-2949: customer returns are tied to the credit note and cannot be booked twice. */
describe('Credit note stock return (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantPrisma: PrismaService;
  let authService: AuthService;
  let tenant: TestTenantResult;
  let owner: string;
  let siteId: string;
  let catalogItemId: string;
  let locationId: string;
  let creditNoteId: string;
  let creditNumber: string;

  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function roleToken(role: TenantMemberRole) {
    await tenantPrisma.tenantMember.updateMany({
      where: { tenant_id: tenant.tenantId, user: { firebaseUid: tenant.firebaseUid } },
      data: { role },
    });
    return createTestAuthToken(authService, tenant);
  }

  const receive = (token: string, quantity: number) =>
    request(app.getHttpServer())
      .post(`/api/inventory/${catalogItemId}/receive`)
      .set(bearer(token))
      .send({ locationId, quantity, creditNoteId });

  const stockReturns = (token: string) =>
    request(app.getHttpServer())
      .get(`/api/credit-notes/${creditNoteId}/stock-returns`)
      .set(bearer(token));

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    prisma = app.get<PrismaService>(PrismaService);
    authService = app.get<AuthService>(AuthService);
    tenant = await createTestTenant(prisma, 'aut2949');
    tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    owner = createTestAuthToken(authService, tenant);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);

    await seedReadySellerAndAccountingProfile(prisma, tenant.tenantId);
    const customer = await seedInvoiceReadyCustomer(prisma, tenant.tenantId);
    const item = await tenantPrisma.catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `AUT2949-${Date.now()}`,
        name: 'Oil Filter',
        cost_price: 35,
        retail_price: 50,
      },
    });
    catalogItemId = item.id;
    const location = await tenantPrisma.storageLocation.create({
      data: {
        tenant_id: tenant.tenantId,
        code: `LOC-${Date.now()}`,
        name: 'Warehouse',
        type: 'bin',
        site_id: siteId,
      },
    });
    locationId = location.id;
    await tenantPrisma.inventoryStock.create({
      data: {
        tenant_id: tenant.tenantId,
        catalog_item_id: catalogItemId,
        site_id: siteId,
        location_id: locationId,
        quantity_on_hand: 10,
      },
    });

    const order = await request(app.getHttpServer())
      .post('/api/sales-orders')
      .set(bearer(owner))
      .send({
        customer_id: customer.id,
        items: [
          {
            catalog_item_id: catalogItemId,
            description: 'Oil Filter',
            quantity: 2,
            unit_price: 50,
            tax_rate: 20,
          },
        ],
      })
      .expect(201);
    const invoice = await request(app.getHttpServer())
      .post(`/api/sales-orders/${order.body.id}/create-invoice`)
      .set(bearer(owner))
      .expect(201);
    const issued = await request(app.getHttpServer())
      .put(`/api/sales/invoices/${invoice.body.id}/finalize`)
      .set(bearer(owner))
      .expect(200);
    // The credit note is dated like the invoice, so the spec holds on any day.
    const draft = await request(app.getHttpServer())
      .post(`/api/invoices/${invoice.body.id}/credit-notes`)
      .set(bearer(owner))
      .send({
        date: String(issued.body.date).slice(0, 10),
        reason: 'Return',
        mode: 'FULL',
      })
      .expect(201);
    const final = await request(app.getHttpServer())
      .post(`/api/credit-notes/${draft.body.id}/finalize`)
      .set(bearer(owner))
      .send({
        expectedVersion: draft.body.version,
        idempotencyKey: 'aut2949-final',
      })
      .expect(201);
    creditNoteId = final.body.id;
    creditNumber = final.body.creditNumber;
  });

  afterAll(async () => {
    await cleanupE2eTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app, prisma);
  });

  it('refuses more than the credited quantity with a code', async () => {
    const refused = await receive(owner, 3).expect(409);
    expect(refused.body.code).toBe('CREDIT_NOTE_STOCK_RETURN_EXCEEDED');
  });

  it('books a partial return and shows the rest', async () => {
    await receive(owner, 1).expect(204);

    const partial = await stockReturns(owner).expect(200);
    expect(partial.body.lines).toMatchObject([
      { itemId: catalogItemId, bookedQuantity: '1', remainingQuantity: '1' },
    ]);
  });

  it('books the rest only once on a double click', async () => {
    const [first, second] = await Promise.all([
      receive(owner, 1),
      receive(owner, 1),
    ]);

    expect([first.status, second.status].sort()).toEqual([204, 409]);
    const receipts = await tenantPrisma.inventoryTransaction.findMany({
      where: { tenant_id: tenant.tenantId, reference_id: creditNumber },
    });
    expect(receipts).toHaveLength(2);
  });

  it('links the ledger row to the credit note', async () => {
    const history = await request(app.getHttpServer())
      .get(`/api/inventory/${catalogItemId}/history`)
      .set(bearer(owner))
      .expect(200);
    expect(history.body.data[0].reference).toEqual({
      kind: 'CREDIT_NOTE',
      number: creditNumber,
      document_id: creditNoteId,
    });
  });

  it.each([TenantMemberRole.ACCOUNTING, TenantMemberRole.SALES])(
    'shows the state to %s and refuses its booking',
    async (role) => {
      const token = await roleToken(role);
      const status = await stockReturns(token).expect(200);
      expect(status.body.lines[0].remainingQuantity).toBe('0');
      await receive(token, 1).expect(403);
    },
  );

  it('refuses the state to a TECH', async () => {
    await stockReturns(await roleToken(TenantMemberRole.TECH)).expect(403);
  });
});
