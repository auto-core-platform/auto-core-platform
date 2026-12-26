import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** AUT-4594: a supplier bill for more than was delivered, or before the goods. */
describe('Supplier bill for more than was delivered (e2e, AUT-4594)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let token: string;
  let vendorId: string;
  let sequence = 0;
  const today = () => new Date().toISOString().slice(0, 10);

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get<PrismaService>(PrismaService);
    const testTenant = await createTestTenant(basePrisma);
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    token = createTestAuthToken(app.get(AuthService), testTenant);
    const vendor = await prisma.vendor.create({
      data: {
        tenant_id: tenantId,
        name: 'Teile Beispiel GmbH',
        email: 'teile@example.com',
        account_number: 'K-4594',
      },
    });
    vendorId = vendor.id;
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app, basePrisma);
  });

  const api = () => request(app.getHttpServer());
  const auth = (req: request.Test) =>
    req.set('Authorization', `Bearer ${token}`);

  const catalogItem = () => {
    sequence += 1;
    return prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `FILTER-${sequence}`,
        name: `Filter ${sequence}`,
        cost_price: 10,
        retail_price: 20,
      },
    });
  };

  /** A sent order over 10 filters at 10.00, optionally with a second line. */
  async function orderTenFilters(secondLine = false) {
    const item = await catalogItem();
    const other = secondLine ? [await catalogItem()] : [];
    const order = await auth(api().post('/api/purchase-orders'))
      .send({
        vendorId,
        items: [
          { catalogItemId: item.id, quantity: 10, unitCost: 10 },
          ...other.map(({ id }) => ({
            catalogItemId: id,
            quantity: 1,
            unitCost: 10,
          })),
        ],
      })
      .expect(201);
    await auth(
      api().post(`/api/purchase-orders/${order.body.id}/mark-as-sent`),
    ).expect(200);
    return {
      orderId: order.body.id as string,
      itemId: (
        order.body.items as Array<{ id: string; catalog_item_id: string }>
      ).find((row) => row.catalog_item_id === item.id)!.id,
      catalogItemId: item.id,
    };
  }

  const receive = (orderId: string, itemId: string, quantity: number) =>
    auth(api().post(`/api/purchase-orders/${orderId}/receive`))
      .send({ items: [{ itemId, quantity }] })
      .expect(201);

  async function draftBill(itemId: string, quantity: number, unitPrice = 10) {
    const response = await auth(api().post('/api/purchase-invoices'))
      .send({
        vendorId,
        vendorInvoiceNumber: `RE-4594-${(sequence += 1)}`,
        invoiceDate: today(),
        dueDate: today(),
        items: [
          {
            purchaseOrderItemId: itemId,
            description: 'Filter',
            quantity,
            unitPrice,
            taxRate: 20,
          },
        ],
      })
      .expect(201);
    return response.body.id as string;
  }

  const post = (billId: string, body: object = {}) =>
    auth(api().patch(`/api/purchase-invoices/${billId}/post`)).send(body);

  const readBill = async (billId: string) =>
    (await auth(api().get(`/api/purchase-invoices/${billId}`)).expect(200))
      .body;

  const unbilled = async (itemId: string) => {
    const response = await auth(
      api().get(`/api/vendors/${vendorId}/unbilled-receipts`),
    ).expect(200);
    return (response.body as Array<{ purchaseOrderItemId: string }>).find(
      (row) => row.purchaseOrderItemId === itemId,
    );
  };

  const listRow = async (billId: string) => {
    const response = await auth(
      api().get('/api/purchase-invoices?status=POSTED&pageSize=100'),
    ).expect(200);
    return (
      response.body.data as Array<{ id: string; has_missing_goods: boolean }>
    ).find((row) => row.id === billId);
  };

  const stockReceived = async (catalogItemId: string) => {
    const rows = await prisma.inventoryTransaction.findMany({
      where: { tenant_id: tenantId, item_id: catalogItemId },
    });
    return rows.reduce((sum, row) => sum + Number(row.quantity), 0);
  };

  it('WHEN 10 are billed and 6 arrived with "goods follow" THEN the bill equals the paper, stock counts 6 and the receipt of 4 leaves nothing open', async () => {
    const { orderId, itemId, catalogItemId } = await orderTenFilters();
    await receive(orderId, itemId, 6);
    const billId = await draftBill(itemId, 10);

    const draft = await readBill(billId);
    expect(draft.differences).toEqual([
      expect.objectContaining({
        purchaseOrderItemId: itemId,
        shortageQuantity: '4',
        goodsCanFollow: true,
      }),
    ]);
    const refused = await post(billId).expect(409);
    expect(refused.body.code).toBe(
      'PURCHASE_INVOICE_DIFFERENCE_CHOICE_REQUIRED',
    );

    const posted = await post(billId, {
      differences: [
        { purchaseOrderItemId: itemId, shortageChoice: 'GOODS_FOLLOW' },
      ],
    }).expect(200);
    expect(Number(posted.body.total_amount)).toBe(120);
    expect(posted.body.lines[0].missing_quantity).toBe('4');
    expect(posted.body.expected_credit_total).toBe('0.00');
    expect((await listRow(billId))?.has_missing_goods).toBe(true);
    // The monthly stock figures come from the ledger: received goods only.
    expect(await stockReceived(catalogItemId)).toBe(6);

    await receive(orderId, itemId, 4);

    expect(await unbilled(itemId)).toBeUndefined();
    expect((await listRow(billId))?.has_missing_goods).toBe(false);
    expect((await readBill(billId)).lines[0].missing_quantity).toBe('0');
    expect(await stockReceived(catalogItemId)).toBe(10);
  });

  it('WHEN the bill comes before any receipt THEN it is linked to the order and the receipt is not billable again', async () => {
    const { orderId, itemId, catalogItemId } = await orderTenFilters();
    expect(await unbilled(itemId)).toMatchObject({
      quantityPending: 0,
      quantityAwaited: 10,
    });
    const billId = await draftBill(itemId, 10);
    await post(billId, {
      differences: [
        { purchaseOrderItemId: itemId, shortageChoice: 'GOODS_FOLLOW' },
      ],
    }).expect(200);
    expect(await stockReceived(catalogItemId)).toBe(0);

    await receive(orderId, itemId, 10);

    expect(await unbilled(itemId)).toBeUndefined();
  });

  it('WHEN a complaint is chosen THEN the expected credit is listed and a supplier credit for the bill closes it', async () => {
    const { orderId, itemId } = await orderTenFilters();
    await receive(orderId, itemId, 6);
    const billId = await draftBill(itemId, 10, 11);
    await post(billId, {
      differences: [
        {
          purchaseOrderItemId: itemId,
          shortageChoice: 'COMPLAINT',
          priceChoice: 'COMPLAINT',
        },
      ],
    }).expect(200);

    // 4 x 11.00 missing + 6 x 1.00 too expensive, plus 20 %.
    const listed = async () =>
      (
        await auth(
          api().get(`/api/vendor-credit-notes/expected?vendorId=${vendorId}`),
        ).expect(200)
      ).body.data as Array<{
        purchase_invoice_id: string;
        open_amount: string;
      }>;
    expect(await listed()).toContainEqual(
      expect.objectContaining({
        purchase_invoice_id: billId,
        open_amount: '60.00',
      }),
    );

    const bill = await readBill(billId);
    await prisma.vendorCreditNote.create({
      data: {
        tenant_id: tenantId,
        vendor_id: vendorId,
        purchase_invoice_id: billId,
        legal_entity_id: bill.legal_entity_id,
        credit_number: 'GS-4594',
        credit_number_normalized: 'gs-4594',
        credit_date: new Date(today()),
        total_amount: 60,
        remaining_amount: 60,
        tax_rate: 20,
        document_storage_bucket: 'e2e',
        document_storage_key: 'e2e/gs-4594.pdf',
        document_sha256: 'e2e',
        document_filename: 'gs-4594.pdf',
        document_content_type: 'application/pdf',
        document_size_bytes: 1,
      },
    });

    expect(
      (await listed()).map((row) => row.purchase_invoice_id),
    ).not.toContain(billId);
    expect((await readBill(billId)).expected_credit_open).toBe('0.00');
  });

  it('WHEN the order with billed, missing goods is cancelled THEN a complaint must be chosen', async () => {
    const { orderId, itemId } = await orderTenFilters();
    await receive(orderId, itemId, 6);
    const billId = await draftBill(itemId, 10);
    await post(billId, {
      differences: [
        { purchaseOrderItemId: itemId, shortageChoice: 'GOODS_FOLLOW' },
      ],
    }).expect(200);

    const refused = await auth(
      api().post(`/api/purchase-orders/${orderId}/cancel`),
    )
      .send({ reason: 'Nicht mehr lieferbar' })
      .expect(409);
    expect(refused.body).toMatchObject({
      code: 'PURCHASE_ORDER_BILLED_NOT_RECEIVED',
    });

    await auth(api().post(`/api/purchase-orders/${orderId}/cancel`))
      .send({ reason: 'Nicht mehr lieferbar', complaintForBilledGoods: true })
      .expect(200);
    const bill = await readBill(billId);
    expect(bill.lines[0].shortage_choice).toBe('COMPLAINT');
    expect(bill.expected_credit_open).toBe('48.00');
  });

  it('WHEN an order line with billed, missing goods is reduced or removed THEN a complaint must be chosen', async () => {
    // A sent order keeps at least one line.
    const { orderId, itemId } = await orderTenFilters(true);
    const billId = await draftBill(itemId, 10);
    await post(billId, {
      differences: [
        { purchaseOrderItemId: itemId, shortageChoice: 'GOODS_FOLLOW' },
      ],
    }).expect(200);
    const line = `/api/purchase-orders/${orderId}/items/${itemId}`;

    const reduced = await auth(api().patch(line))
      .send({ quantity: 6 })
      .expect(409);
    expect(reduced.body.code).toBe('PURCHASE_ORDER_BILLED_NOT_RECEIVED');
    await auth(api().patch(line))
      .send({ quantity: 6, complaintForBilledGoods: true })
      .expect(200);
    expect((await readBill(billId)).expected_credit_open).toBe('48.00');

    await auth(api().delete(line)).expect(409);
    await auth(api().delete(`${line}?complaintForBilledGoods=true`)).expect(
      200,
    );
    expect((await readBill(billId)).expected_credit_open).toBe('120.00');
  });

  it('WHEN a draft of a cancelled order is posted THEN "goods follow" is refused', async () => {
    const { orderId, itemId } = await orderTenFilters();
    await receive(orderId, itemId, 6);
    const billId = await draftBill(itemId, 10);
    await auth(api().post(`/api/purchase-orders/${orderId}/cancel`))
      .send({ reason: 'Rest nicht lieferbar' })
      .expect(200);

    const refused = await post(billId, {
      differences: [
        { purchaseOrderItemId: itemId, shortageChoice: 'GOODS_FOLLOW' },
      ],
    }).expect(409);
    expect(refused.body.code).toBe('PURCHASE_INVOICE_GOODS_WILL_NOT_FOLLOW');
  });

  it('WHEN a wrong bill is returned THEN it is not posted and its quantities are billable again', async () => {
    const { orderId, itemId } = await orderTenFilters();
    await receive(orderId, itemId, 6);
    const billId = await draftBill(itemId, 10);

    await auth(api().post(`/api/purchase-invoices/${billId}/return-to-vendor`))
      .send({ reason: '   ' })
      .expect(400);
    const returned = await auth(
      api().post(`/api/purchase-invoices/${billId}/return-to-vendor`),
    )
      .send({ reason: 'Menge falsch' })
      .expect(201);

    expect(returned.body).toMatchObject({
      status: 'CANCELLED',
      cancel_reason: 'Menge falsch',
      invoice_number: null,
    });
    expect(await unbilled(itemId)).toMatchObject({ quantityPending: 6 });
  });
});
