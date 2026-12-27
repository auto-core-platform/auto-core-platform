import request from 'supertest';
import {
  createSalesInvoiceSuite,
  disposeSalesInvoiceSuite,
  type SalesInvoiceSuite,
} from './helpers/sales-invoice-suite.js';

/** AUT-3341: line and whole-invoice discounts are set, changed and removed on a sales-order draft. */
describe('Invoice draft discounts (AUT-3341, e2e)', () => {
  let suite: SalesInvoiceSuite;
  let draftId: string;

  beforeAll(async () => {
    suite = await createSalesInvoiceSuite();
    const order = await request(suite.app.getHttpServer())
      .post('/api/sales-orders')
      .set('Authorization', `Bearer ${suite.authToken}`)
      .send({
        customer_id: suite.customerId,
        items: [
          {
            catalog_item_id: suite.catalogItemId,
            description: 'Discount item',
            quantity: 1,
            unit_price: 100,
            tax_rate: 20,
          },
        ],
      })
      .expect(201);
    await suite.prisma.salesOrder.updateMany({
      where: { id: order.body.id },
      data: { status: 'CONFIRMED' },
    });
    const draft = await request(suite.app.getHttpServer())
      .post(`/api/sales-orders/${order.body.id}/create-invoice`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .expect(201);
    draftId = draft.body.id;
  });

  afterAll(async () => {
    await disposeSalesInvoiceSuite(suite);
  });

  const save = (line: object, header: object = {}) =>
    request(suite.app.getHttpServer())
      .patch(`/api/sales/invoices/${draftId}`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .send({
        customerId: suite.customerId,
        items: [
          {
            catalogItemId: suite.catalogItemId,
            description: 'Discount item',
            quantity: 1,
            unitPrice: 100,
            taxRate: 20,
            ...line,
          },
          {
            description: 'Freie Position',
            quantity: 1,
            unitPrice: 100,
            taxRate: 20,
            lineDiscountType: 'FLAT_AMOUNT',
            lineDiscountValue: 20,
          },
        ],
        ...header,
      });

  const percent = (value: number) => ({
    lineDiscountType: 'PERCENTAGE',
    lineDiscountValue: value,
  });

  const stored = () =>
    suite.prisma.invoice.findFirstOrThrow({
      where: { id: draftId, tenant_id: suite.tenantId },
      include: { items: { orderBy: { position: 'asc' } } },
    });

  it('WHEN line and invoice discounts are set, changed and removed THEN the totals follow', async () => {
    await save(percent(10), {
      globalDiscountType: 'PERCENTAGE',
      globalDiscountValue: 10,
    }).expect(200);
    let draft = await stored();
    expect(draft.items.map((i) => Number(i.line_discount_value))).toEqual([
      10, 20,
    ]);
    expect(Number(draft.total_net)).toBe(153);

    await save(percent(5), {
      globalDiscountType: 'FLAT_AMOUNT',
      globalDiscountValue: 15,
    }).expect(200);
    draft = await stored();
    expect(Number(draft.total_net)).toBe(160);
    expect(Number(draft.total_gross)).toBe(192);

    await save(
      { lineDiscountType: null, lineDiscountValue: null },
      { globalDiscountType: null, globalDiscountValue: null },
    ).expect(200);
    draft = await stored();
    expect(draft.global_discount_type).toBeNull();
    expect(draft.items[0].line_discount_type).toBeNull();
    expect(Number(draft.total_net)).toBe(180);
  });

  it('WHEN a discount is over 100 % or over the sum THEN it is refused and nothing changes', async () => {
    const before = await stored();
    for (const header of [
      { globalDiscountType: 'PERCENTAGE', globalDiscountValue: 101 },
      { globalDiscountType: 'FLAT_AMOUNT', globalDiscountValue: 180.01 },
    ]) {
      const refused = await save({}, header).expect(422);
      expect(refused.body.code).toBe('INVOICE_DISCOUNT_INVALID');
    }
    await save(percent(101)).expect(422);
    expect((await stored()).updatedAt).toEqual(before.updatedAt);
  });

  it('WHEN the draft with an invoice discount is previewed THEN a PDF is returned', async () => {
    await save(percent(10), {
      globalDiscountType: 'PERCENTAGE',
      globalDiscountValue: 10,
    }).expect(200);

    const preview = await request(suite.app.getHttpServer())
      .get(`/api/invoices/${draftId}/preview`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .expect(200);

    expect(preview.headers['content-type']).toContain('application/pdf');
  });
});
