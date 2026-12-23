import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import {
  createSalesInvoiceSuite,
  disposeSalesInvoiceSuite,
  type SalesInvoiceSuite,
} from './helpers/sales-invoice-suite.js';
import {
  createMemberBearer,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';

/** AUT-3323: saving an invoice draft on a stale version is refused; no line disappears silently. */
describe('Invoice draft version check (AUT-3323, e2e)', () => {
  let suite: SalesInvoiceSuite;
  let salesBearer: string;
  let adminBearer: string;
  let draftId: string;

  beforeAll(async () => {
    suite = await createSalesInvoiceSuite();
    const { app, basePrisma, prisma, tenantId, authToken } = suite;
    const server = app.getHttpServer();
    const authService = app.get(AuthService);
    salesBearer = await createMemberBearer(
      basePrisma,
      authService,
      { tenantId } as never,
      'SALES',
    );
    adminBearer = await createMemberBearer(
      basePrisma,
      authService,
      { tenantId } as never,
      'ADMIN',
    );
    await basePrisma.user.update({
      where: { firebaseUid: `e2e-admin-${tenantId}` },
      data: { firstName: 'Berta', lastName: 'Beispiel' },
    });
    const siteId = await resolveTestMainSiteId(prisma, tenantId);
    for (const role of ['sales', 'admin']) {
      const user = await basePrisma.user.findUniqueOrThrow({
        where: { firebaseUid: `e2e-${role}-${tenantId}` },
        select: { id: true },
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: user.id,
          site_id: siteId,
          is_active: true,
        },
      });
    }

    const order = await request(server)
      .post('/api/sales-orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customer_id: suite.customerId,
        items: [
          {
            catalog_item_id: suite.catalogItemId,
            description: 'Version check item',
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
    const draft = await request(server)
      .post(`/api/sales-orders/${order.body.id}/create-invoice`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);
    draftId = draft.body.id;
  });

  afterAll(async () => {
    await disposeSalesInvoiceSuite(suite);
  });

  const save = (
    bearer: string,
    description: string,
    unitPrice: number,
    expectedUpdatedAt?: string,
  ) =>
    request(suite.app.getHttpServer())
      .patch(`/api/sales/invoices/${draftId}`)
      .set('Authorization', bearer)
      .send({
        customerId: suite.customerId,
        items: [{ description, quantity: 1, unitPrice, taxRate: 20 }],
        ...(expectedUpdatedAt ? { expectedUpdatedAt } : {}),
      });

  const loadedVersion = async () =>
    (
      await request(suite.app.getHttpServer())
        .get(`/api/sales/invoices/${draftId}`)
        .set('Authorization', salesBearer)
        .expect(200)
    ).body.updatedAt as string;

  const storedLines = async () =>
    (
      await suite.prisma.invoiceItem.findMany({
        where: { invoice_id: draftId },
      })
    ).map((item) => item.description);

  it('WHEN the draft was saved by someone else THEN a save on the old version is a 409 INVOICE_DRAFT_VERSION_STALE naming them and their lines stay', async () => {
    const opened = await loadedVersion();

    await save(adminBearer, 'Andere Person', 500, opened).expect(200);
    const conflict = await save(salesBearer, 'Alter Stand', 101, opened).expect(
      409,
    );

    expect(conflict.body.code).toBe('INVOICE_DRAFT_VERSION_STALE');
    expect(conflict.body.params).toEqual({ changedBy: 'Berta Beispiel' });
    expect(await storedLines()).toEqual(['Andere Person']);
  });

  it('WHEN one user saves again and again with the returned version THEN no save conflicts', async () => {
    let version = await loadedVersion();
    for (const price of [101, 102, 103]) {
      const saved = await save(salesBearer, 'Eigene Zeile', price, version);
      expect(saved.status).toBe(200);
      version = saved.body.updatedAt;
    }
    expect(await storedLines()).toEqual(['Eigene Zeile']);
  });

  it('WHEN a client sends no version THEN the draft is saved as before', async () => {
    await save(salesBearer, 'Ohne Version', 110).expect(200);
    expect(await storedLines()).toEqual(['Ohne Version']);
  });

  it('WHEN the version is not a timestamp THEN the save is rejected with 400', async () => {
    await save(salesBearer, 'Kaputt', 1, 'gestern').expect(400);
    expect(await storedLines()).toEqual(['Ohne Version']);
  });

  it('WHEN the draft was issued in the meantime THEN the answer stays INVOICE_NOT_DRAFT', async () => {
    const opened = await loadedVersion();
    await suite.prisma.invoice.updateMany({
      where: { id: draftId },
      data: { status: 'ISSUED' },
    });

    const refused = await save(salesBearer, 'Zu spät', 1, opened).expect(409);

    expect(refused.body.code).toBe('INVOICE_NOT_DRAFT');
  });
});
