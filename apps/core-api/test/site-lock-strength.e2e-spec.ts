import request from 'supertest';
import {
  setupAccountingInvoiceSuite,
  type AccountingInvoiceSuite,
} from './helpers/accounting-invoice-suite.js';
import { sendWhileIntakeHoldsSettings } from './helpers/lock-order.js';
import { teardownTestApp } from './test-lifecycle.js';

// The other request has taken a document number and then inserts its document, which checks the key of the site.
describe('A site lock lets the document of another request in (e2e)', () => {
  let suite: AccountingInvoiceSuite;

  beforeAll(async () => {
    suite = await setupAccountingInvoiceSuite('site-lock-strength');
    // The row whose numbers both requests take; otherwise the first number creates it.
    await suite.tenantPrisma.financeSettings.upsert({
      where: { tenant_id: suite.tenant.tenantId },
      update: {},
      create: {
        tenant_id: suite.tenant.tenantId,
        workshop_order_prefix: 'WO-LOCK-',
      },
    });
  });

  afterAll(async () => {
    await teardownTestApp(suite.app);
  });

  const postWhileNumberIsTaken = (path: string, body: object) =>
    sendWhileIntakeHoldsSettings(
      { ...suite, tenantId: suite.tenant.tenantId },
      () =>
        request(suite.app.getHttpServer())
          .post(path)
          .set('Authorization', `Bearer ${suite.authToken}`)
          .send(body),
    );

  it('creates a sales order while another document takes its number', async () => {
    const item = await suite.tenantPrisma.catalogItem.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        sku: `LOCK-${Date.now()}`,
        name: 'Brake disc',
        retail_price: 49.9,
        cost_price: 20,
      },
    });

    const response = await postWhileNumberIsTaken('/api/sales-orders', {
      customer_id: suite.customerId,
      items: [
        {
          catalog_item_id: item.id,
          description: 'Brake disc',
          quantity: 1,
          unit_price: 49.9,
        },
      ],
    });

    expect(response.status).toBe(201);
  }, 30_000);

  it('creates a workshop order while another document takes its number', async () => {
    const response = await postWhileNumberIsTaken('/api/workshop/orders', {
      customerId: suite.customerId,
      vehicleId: suite.vehicleId,
      odometer: 120000,
      fuelLevel: 40,
      notes: 'Lock order',
    });

    expect(response.status).toBe(201);
  }, 30_000);
});
