import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  createPurchaseBillE2e,
  type PurchaseBillE2e,
} from './helpers/purchase-bill-e2e.js';

/** AUT-4594: a supplier bill for more than was delivered, or before the goods. */
describe('Supplier bill for more than was delivered (e2e, AUT-4594)', () => {
  let e2e: PurchaseBillE2e;
  let prisma: PurchaseBillE2e['prisma'];
  let tenantId: string;
  let vendorId: string;
  let receive: PurchaseBillE2e['receive'];
  let sequence = 0;
  const today = () => new Date().toISOString().slice(0, 10);

  beforeAll(async () => {
    e2e = await createPurchaseBillE2e('K-4594');
    ({ prisma, tenantId, vendorId, receive } = e2e);
  });

  afterAll(async () => {
    await e2e?.close();
  });

  const api = () => e2e.api();
  const auth = (req: request.Test) => e2e.auth(req);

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

  const unbilled = async (itemId: string, invoiceId?: string) => {
    const response = await auth(
      api()
        .get(`/api/vendors/${vendorId}/unbilled-receipts`)
        .query({ invoiceId }),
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

  it('WHEN a complaint is chosen THEN the expected credit is listed, a supplier credit closes it and a later delivery can be billed', async () => {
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

    expect((await listRow(billId))?.has_missing_goods).toBe(true);
    await auth(api().post('/api/vendor-credit-notes'))
      .field('vendorId', vendorId)
      .field('purchaseInvoiceId', billId)
      .field('creditNumber', 'GS-4594')
      .field('creditDate', today())
      .field('amount', '60')
      .field('taxRate', '20')
      .attach('file', Buffer.from('%PDF-1.4 credit note'), 'gs-4594.pdf')
      .expect(201);

    expect(
      (await listed()).map((row) => row.purchase_invoice_id),
    ).not.toContain(billId);
    const credited = await readBill(billId);
    expect(credited.expected_credit_open).toBe('0.00');
    expect(credited.lines[0].missing_quantity).toBe('0');
    expect((await listRow(billId))?.has_missing_goods).toBe(false);

    // The supplier delivers the 4 credited pieces after all and bills them again.
    expect(await unbilled(itemId)).toMatchObject({ quantityAwaited: 4 });
    await receive(orderId, itemId, 4);
    expect(await unbilled(itemId)).toMatchObject({ quantityPending: 4 });
    await post(await draftBill(itemId, 4)).expect(200);
    expect(await unbilled(itemId)).toBeUndefined();
  });

  it('WHEN a billed, missing part is replaced by the supplier THEN a complaint must be chosen', async () => {
    const { orderId, itemId } = await orderTenFilters();
    await receive(orderId, itemId, 6);
    const billId = await draftBill(itemId, 10);
    await post(billId, {
      differences: [
        { purchaseOrderItemId: itemId, shortageChoice: 'GOODS_FOLLOW' },
      ],
    }).expect(200);
    const replace = (body: object = {}) =>
      auth(api().post(`/api/purchase-orders/${orderId}/replacements`)).send({
        source: 'SUPPLIER_CONFIRMATION',
        oldLines: [{ itemId, quantity: 4, expectedReplaced: 0 }],
        newParts: [
          {
            sku: `REPL-4594-${Date.now()}`,
            name: 'Replacement filter',
            quantity: 4,
            unitCost: 10,
            salesPrice: 20,
          },
        ],
        ...body,
      });

    const refused = await replace().expect(409);
    expect(refused.body.code).toBe('PURCHASE_ORDER_BILLED_NOT_RECEIVED');

    await replace({ complaintForBilledGoods: true }).expect(201);

    const bill = await readBill(billId);
    expect(bill.expected_credit_open).toBe('48.00');
    expect(bill.lines[0].missing_quantity).toBe('0');
    expect(await unbilled(itemId)).toBeUndefined();
  });

  it('WHEN the supplier confirms the cancellation of billed, missing goods THEN a complaint must be chosen', async () => {
    const { orderId, itemId } = await orderTenFilters();
    await receive(orderId, itemId, 6);
    const billId = await draftBill(itemId, 10);
    await post(billId, {
      differences: [
        { purchaseOrderItemId: itemId, shortageChoice: 'GOODS_FOLLOW' },
      ],
    }).expect(200);
    const cancellation = (step: string, body: object) =>
      auth(api().post(`/api/part-cancellations/${itemId}/${step}`)).send(body);
    await cancellation('request', {
      channel: 'PHONE',
      contactName: 'Frau Huber',
    }).expect(204);

    const refused = await cancellation('answer', {
      answer: 'CONFIRMED',
    }).expect(409);
    expect(refused.body.code).toBe('PURCHASE_ORDER_BILLED_NOT_RECEIVED');

    await cancellation('answer', {
      answer: 'CONFIRMED',
      complaintForBilledGoods: true,
    }).expect(204);

    const bill = await readBill(billId);
    expect(bill.expected_credit_open).toBe('48.00');
    expect(bill.lines[0].missing_quantity).toBe('0');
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

  const tenPiecesInThreeDrafts = async () => {
    const { orderId, itemId } = await orderTenFilters();
    await receive(orderId, itemId, 10);
    const drafts = [
      await draftBill(itemId, 10),
      await draftBill(itemId, 10),
      await draftBill(itemId, 10),
    ] as const;
    return { itemId, drafts };
  };

  it('WHEN three drafts bill the same 10 delivered pieces THEN only the bills after the first posted one report them missing (AUT-4717)', async () => {
    const { itemId, drafts } = await tenPiecesInThreeDrafts();
    const [first, second] = drafts;

    expect((await readBill(first)).differences).toEqual([]);
    const posted = await post(first).expect(200);
    expect(Number(posted.body.lines[0].shortage_quantity)).toBe(0);
    expect(posted.body.expected_credit_total).toBe('0.00');

    expect((await readBill(second)).differences).toEqual([
      expect.objectContaining({
        purchaseOrderItemId: itemId,
        shortageQuantity: '10',
      }),
    ]);
    const refused = await post(second).expect(409);
    expect(refused.body.code).toBe(
      'PURCHASE_INVOICE_DIFFERENCE_CHOICE_REQUIRED',
    );
    const complained = await post(second, {
      differences: [
        { purchaseOrderItemId: itemId, shortageChoice: 'COMPLAINT' },
      ],
    }).expect(200);
    expect(Number(complained.body.lines[0].shortage_quantity)).toBe(10);
    expect(complained.body.expected_credit_total).toBe('120.00');
  });

  it('WHEN two drafts of the same order line are posted at the same time THEN exactly one posts without a choice (AUT-4717)', async () => {
    const { drafts } = await tenPiecesInThreeDrafts();

    const responses = await Promise.all([post(drafts[0]), post(drafts[1])]);

    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(responses.find(({ status }) => status === 409)!.body.code).toBe(
      'PURCHASE_INVOICE_DIFFERENCE_CHOICE_REQUIRED',
    );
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

  const daysAgo = (days: number) =>
    new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

  const receiveOn = (
    orderId: string,
    items: Array<{ itemId: string; quantity: number }>,
    receivedOn: string,
    deliveryNoteNumber?: string,
  ) =>
    auth(api().post(`/api/purchase-orders/${orderId}/receive`))
      .send({ items, receivedOn, deliveryNoteNumber })
      .expect(201);

  it('WHEN two deliveries arrived on different days THEN each is listed with its day, and a saved draft does not count its own lines (AUT-4880)', async () => {
    const { orderId, itemId } = await orderTenFilters();
    // Booked in the wrong order: the list is sorted by delivery day.
    await receiveOn(orderId, [{ itemId, quantity: 4 }], daysAgo(5));
    await receiveOn(
      orderId,
      [{ itemId, quantity: 6 }],
      daysAgo(10),
      'LS-4880-1',
    );
    const deliveries = [
      {
        receivedOn: daysAgo(10),
        deliveryNoteNumber: 'LS-4880-1',
        quantity: 6,
      },
      { receivedOn: daysAgo(5), deliveryNoteNumber: null, quantity: 4 },
    ];
    expect(await unbilled(itemId)).toMatchObject({
      quantityPending: 10,
      quantityBilledElsewhere: 0,
      deliveries,
    });

    const billId = await draftBill(itemId, 6);

    expect(await unbilled(itemId)).toMatchObject({
      quantityPending: 4,
      quantityBilledElsewhere: 6,
      deliveries,
    });
    expect(await unbilled(itemId, billId)).toMatchObject({
      quantityPending: 10,
      quantityBilledElsewhere: 0,
      deliveries,
    });
  });

  /** 60 sent orders of 5 lines each, 2 pieces per line at 10.00, all delivered. */
  async function deliverSixtyOrders() {
    const { id: siteId } = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    const orderIds = Array.from({ length: 60 }, () => randomUUID());
    const lines = orderIds.flatMap((orderId, order) =>
      Array.from({ length: 5 }, (_, line) => ({
        id: randomUUID(),
        orderId,
        catalogItemId: randomUUID(),
        name: `Part ${order}-${line}`,
        lineNo: line,
      })),
    );
    await prisma.catalogItem.createMany({
      data: lines.map((line) => ({
        id: line.catalogItemId,
        tenant_id: tenantId,
        sku: `BULK-${line.name}`,
        name: line.name,
        cost_price: 10,
        retail_price: 20,
      })),
    });
    await prisma.purchaseOrder.createMany({
      data: orderIds.map((id, order) => ({
        id,
        tenant_id: tenantId,
        site_id: siteId,
        vendor_id: vendorId,
        status: 'SENT' as const,
        order_number: `PO-BULK-${order}`,
      })),
    });
    await prisma.purchaseOrderItem.createMany({
      data: lines.map((line) => ({
        id: line.id,
        tenant_id: tenantId,
        purchase_order_id: line.orderId,
        catalog_item_id: line.catalogItemId,
        line_no: line.lineNo,
        quantity: 2,
        unit_cost: 10,
      })),
    });
    for (const orderId of orderIds) {
      await receiveOn(
        orderId,
        lines
          .filter((line) => line.orderId === orderId)
          .map((line) => ({ itemId: line.id, quantity: 2 })),
        daysAgo(5),
      );
    }
    return lines;
  }

  it('WHEN one bill covers 300 lines of 60 orders THEN it is saved, changed and posted (AUT-4880)', async () => {
    const lines = await deliverSixtyOrders();
    const itemIds = lines.map((line) => line.id);
    const bill = (quantity: number) => ({
      vendorId,
      vendorInvoiceNumber: 'RE-4880-300',
      invoiceDate: today(),
      dueDate: today(),
      // Long texts make the request larger than the 100 KB default; 9.00 instead of 10.00 changes the stock value.
      items: lines.map((line) => ({
        purchaseOrderItemId: line.id,
        description: line.name.padEnd(400, '.'),
        quantity,
        unitPrice: 9,
        taxRate: 20,
      })),
    });
    const invoiced = async () => {
      const { _sum } = await prisma.purchaseOrderItem.aggregate({
        where: { tenant_id: tenantId, id: { in: itemIds } },
        _sum: { quantity_invoiced: true },
      });
      return Number(_sum.quantity_invoiced);
    };

    const created = await auth(api().post('/api/purchase-invoices'))
      .send(bill(1))
      .expect(201);
    const billId = created.body.id as string;
    expect(await invoiced()).toBe(300);

    await auth(api().patch(`/api/purchase-invoices/${billId}`))
      .send(bill(2))
      .expect(200);
    expect(await invoiced()).toBe(600);

    const posted = await post(billId).expect(200);
    expect(posted.body.status).toBe('POSTED');
    expect(posted.body.lines).toHaveLength(300);
    expect(Number(posted.body.total_amount)).toBe(6480);
  }, 240_000);
});
