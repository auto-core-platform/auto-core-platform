import request from 'supertest';
import {
  createSalesInvoiceSuite,
  disposeSalesInvoiceSuite,
  type SalesInvoiceSuite,
} from './helpers/sales-invoice-suite.js';

describe('Ledger created_by_user_id on invoice finalize (AUT-1185)', () => {
  let suite: SalesInvoiceSuite;
  const originalWriterFlag = process.env.INVOICE_BRANDING_WRITER_ENABLED;

  beforeAll(async () => {
    process.env.INVOICE_BRANDING_WRITER_ENABLED = 'true';
    suite = await createSalesInvoiceSuite();
  });

  afterAll(async () => {
    if (originalWriterFlag === undefined) {
      delete process.env.INVOICE_BRANDING_WRITER_ENABLED;
    } else {
      process.env.INVOICE_BRANDING_WRITER_ENABLED = originalWriterFlag;
    }
    await disposeSalesInvoiceSuite(suite);
  });

  it('stamps the finalizing user on every SALE_ISSUE row (scenario 5)', async () => {
    const { app, basePrisma, prisma, tenantId, authToken } = suite;
    const api = request(app.getHttpServer());
    const order = await api
      .post('/api/sales-orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customer_id: suite.customerId,
        items: [
          {
            catalog_item_id: suite.catalogItemId,
            description: 'Created-by item',
            quantity: 2,
            unit_price: 20,
            tax_rate: 20,
          },
        ],
      })
      .expect(201);
    await api
      .patch(`/api/sales-orders/${order.body.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ status: 'CONFIRMED' })
      .expect(200);
    const draft = await api
      .post(`/api/sales-orders/${order.body.id}/create-invoice`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);
    const finalized = await api
      .put(`/api/sales/invoices/${draft.body.id}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const user = await basePrisma.user.findFirstOrThrow({
      where: { memberships: { some: { tenant_id: tenantId } } },
      select: { id: true },
    });
    const rows = await prisma.inventoryTransaction.findMany({
      where: {
        type: 'SALE_ISSUE',
        reference_id: finalized.body.invoice_number,
      },
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.created_by_user_id === user.id)).toBe(true);
  });
});
