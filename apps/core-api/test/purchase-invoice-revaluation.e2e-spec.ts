import { TenantContextStorage } from '../src/common/services/tenant-context.storage.js';
import { InventoryValuationService } from '../src/inventory/inventory-valuation.service.js';
import {
  createPurchaseBillE2e,
  type PurchaseBillE2e,
} from './helpers/purchase-bill-e2e.js';

/** AUT-3275: a supplier bill that differs from the order price changes the stock value. */
describe('Stock value follows the supplier bill (e2e, AUT-3275)', () => {
  let e2e: PurchaseBillE2e;
  let prisma: PurchaseBillE2e['prisma'];
  let tenantId: string;
  let vendorId: string;
  let api: PurchaseBillE2e['api'];
  let auth: PurchaseBillE2e['auth'];
  let receive: PurchaseBillE2e['receive'];
  let legalEntityId: string;
  let sequence = 0;
  const today = () => new Date().toISOString().slice(0, 10);

  beforeAll(async () => {
    e2e = await createPurchaseBillE2e('K-3275');
    ({ prisma, tenantId, vendorId, api, auth, receive } = e2e);
    const site = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId },
      select: { legal_entity_id: true },
    });
    legalEntityId = site.legal_entity_id;
  });

  afterAll(async () => {
    await e2e?.close();
  });

  /** Orders 12 pieces of each article at 5.00. */
  async function orderTwelve(articles = 1) {
    const items = await Promise.all(
      Array.from({ length: articles }, () => {
        sequence += 1;
        return prisma.catalogItem.create({
          data: {
            tenant_id: tenantId,
            sku: `REVAL-${sequence}`,
            name: `Teil ${sequence}`,
            cost_price: 5,
            retail_price: 20,
          },
        });
      }),
    );
    const order = await auth(api().post('/api/purchase-orders'))
      .send({
        vendorId,
        items: items.map(({ id }) => ({
          catalogItemId: id,
          quantity: 12,
          unitCost: 5,
        })),
      })
      .expect(201);
    await auth(
      api().post(`/api/purchase-orders/${order.body.id}/mark-as-sent`),
    ).expect(200);
    const rows = order.body.items as Array<{
      id: string;
      catalog_item_id: string;
    }>;
    const lines = items.map(({ id }) => ({
      catalogItemId: id,
      orderItemId: rows.find((row) => row.catalog_item_id === id)!.id,
    }));
    return { orderId: order.body.id as string, lines };
  }

  async function receiveTwelve(articles = 1) {
    const { orderId, lines } = await orderTwelve(articles);
    await auth(api().post(`/api/purchase-orders/${orderId}/receive`))
      .send({
        items: lines.map((line) => ({
          itemId: line.orderItemId,
          quantity: 12,
        })),
      })
      .expect(201);
    return lines;
  }

  /** Takes pieces out of stock, like a consumption. */
  async function consume(catalogItemId: string, quantity: number) {
    const stock = await prisma.inventoryStock.findFirstOrThrow({
      where: { tenant_id: tenantId, catalog_item_id: catalogItemId },
    });
    await auth(api().post(`/api/inventory/${catalogItemId}/adjust`))
      .send({
        locationId: stock.location_id,
        quantity: -quantity,
        reason: 'BREAKAGE',
      })
      .expect(204);
  }

  async function postBill(
    orderItemIds: string[],
    unitPrice: number,
    extra?: { costType: 'FREIGHT' | 'PACKAGING'; amount: number },
    missing = false,
  ) {
    sequence += 1;
    const draft = await auth(api().post('/api/purchase-invoices'))
      .send({
        vendorId,
        vendorInvoiceNumber: `RE-3275-${sequence}`,
        invoiceDate: today(),
        dueDate: today(),
        items: [
          ...orderItemIds.map((purchaseOrderItemId) => ({
            purchaseOrderItemId,
            description: 'Teil',
            quantity: 12,
            unitPrice,
            taxRate: 20,
          })),
          ...(extra
            ? [
                {
                  description: extra.costType,
                  quantity: 1,
                  unitPrice: extra.amount,
                  taxRate: 20,
                  costType: extra.costType,
                },
              ]
            : []),
        ],
      })
      .expect(201);
    const billId = draft.body.id as string;
    await auth(api().patch(`/api/purchase-invoices/${billId}/post`))
      .send({
        differences:
          unitPrice > 5 || missing
            ? orderItemIds.map((purchaseOrderItemId) => ({
                purchaseOrderItemId,
                ...(unitPrice > 5 && { priceChoice: 'ACCEPTED' }),
                ...(missing && { shortageChoice: 'GOODS_FOLLOW' }),
              }))
            : [],
      })
      .expect(200);
    return billId;
  }

  const cancel = (billId: string) =>
    auth(api().patch(`/api/purchase-invoices/${billId}/cancel`))
      .send({ reason: 'Falsch erfasst' })
      .expect(200);

  async function pool(catalogItemId: string) {
    const row = await prisma.inventoryValuation.findFirstOrThrow({
      where: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        catalog_item_id: catalogItemId,
      },
    });
    return {
      average: row.average_unit_cost?.toFixed(4),
      quantity: Number(row.valued_quantity),
    };
  }

  const bookings = async (billId: string) => {
    const rows = await prisma.inventoryRevaluation.findMany({
      where: { tenant_id: tenantId, purchase_invoice_id: billId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => [
      row.stock_amount.toFixed(2),
      row.price_difference_amount.toFixed(2),
    ]);
  };

  it('WHEN 12 received pieces are all in stock and billed at 9.00 THEN the stock value rises by 48.00 and cancelling restores it', async () => {
    const [part] = await receiveTwelve();

    const billId = await postBill([part.orderItemId], 9);

    expect(await pool(part.catalogItemId)).toEqual({
      average: '9.0000',
      quantity: 12,
    });
    expect(await bookings(billId)).toEqual([['48.00', '0.00']]);

    await cancel(billId);

    expect((await pool(part.catalogItemId)).average).toBe('5.0000');
    expect(await bookings(billId)).toEqual([
      ['48.00', '0.00'],
      ['-48.00', '0.00'],
    ]);
  });

  it('WHEN 7 of 12 are used up before the dearer bill THEN 20.00 go to stock and 28.00 to the price difference, and a backfill keeps that value', async () => {
    const [part] = await receiveTwelve();
    await consume(part.catalogItemId, 7);

    const billId = await postBill([part.orderItemId], 9);

    expect(await pool(part.catalogItemId)).toEqual({
      average: '9.0000',
      quantity: 5,
    });
    expect(await bookings(billId)).toEqual([['20.00', '28.00']]);

    await TenantContextStorage.run(() => {
      TenantContextStorage.setUser({
        tenantId,
        userId: 'e2e-revaluation',
        email: 'e2e-revaluation@example.com',
        role: 'ADMIN',
      });
      return e2e.app.get(InventoryValuationService).backfillTenant(tenantId);
    });
    expect((await pool(part.catalogItemId)).average).toBe('9.0000');

    await cancel(billId);
    expect((await pool(part.catalogItemId)).average).toBe('5.0000');
  });

  it('WHEN the bill is cheaper than the order THEN the stock value falls and a counter-entry restores it', async () => {
    const [part] = await receiveTwelve();

    const billId = await postBill([part.orderItemId], 4);
    expect((await pool(part.catalogItemId)).average).toBe('4.0000');

    await auth(api().post(`/api/purchase-invoices/${billId}/counter-entry`))
      .send({ invoiceDate: today(), reason: 'Falsch erfasst' })
      .expect(201);
    expect((await pool(part.catalogItemId)).average).toBe('5.0000');
  });

  it('WHEN the bill comes before the goods THEN each receipt takes its price into stock and cancelling restores it', async () => {
    const { orderId, lines } = await orderTwelve();
    const [part] = lines;

    const billId = await postBill([part.orderItemId], 9, undefined, true);
    expect(await bookings(billId)).toEqual([['0.00', '48.00']]);

    await receive(orderId, part.orderItemId, 5);
    await receive(orderId, part.orderItemId, 7);

    expect(await pool(part.catalogItemId)).toEqual({
      average: '9.0000',
      quantity: 12,
    });
    expect(await bookings(billId)).toEqual([
      ['0.00', '48.00'],
      ['20.00', '-20.00'],
      ['28.00', '-28.00'],
    ]);

    await cancel(billId);
    expect((await pool(part.catalogItemId)).average).toBe('5.0000');
  });

  it('WHEN goods are used up between the receipts of a billed order THEN cancelling takes back only what is left', async () => {
    const { orderId, lines } = await orderTwelve();
    const [part] = lines;
    const billId = await postBill([part.orderItemId], 9, undefined, true);
    await receive(orderId, part.orderItemId, 5);
    await consume(part.catalogItemId, 5);
    await receive(orderId, part.orderItemId, 7);

    await cancel(billId);

    expect(await pool(part.catalogItemId)).toEqual({
      average: '5.0000',
      quantity: 7,
    });
  });

  it('WHEN the billed goods arrive at the billed price THEN nothing is added twice', async () => {
    const { orderId, lines } = await orderTwelve();
    const [part] = lines;
    const billId = await postBill([part.orderItemId], 9, undefined, true);

    await auth(api().post(`/api/purchase-orders/${orderId}/receive`))
      .send({
        items: [{ itemId: part.orderItemId, quantity: 12, unitCost: 9 }],
      })
      .expect(201);

    expect((await pool(part.catalogItemId)).average).toBe('9.0000');
    expect(await bookings(billId)).toEqual([
      ['0.00', '48.00'],
      ['0.00', '-48.00'],
    ]);
  });

  it('WHEN a bill has packaging THEN it raises the stock value', async () => {
    const [part] = await receiveTwelve();

    await postBill([part.orderItemId], 5, {
      costType: 'PACKAGING',
      amount: 12,
    });

    expect((await pool(part.catalogItemId)).average).toBe('6.0000');
  });

  it('WHEN a bill has freight THEN it is split by goods value unless the legal entity switched that off', async () => {
    const [first, second] = await receiveTwelve(2);
    const lines = [first.orderItemId, second.orderItemId];

    await postBill(lines, 5, { costType: 'FREIGHT', amount: 24 });
    // 12.00 of 24.00 per article, 1.00 per piece.
    expect((await pool(first.catalogItemId)).average).toBe('6.0000');
    expect((await pool(second.catalogItemId)).average).toBe('6.0000');

    const [other] = await receiveTwelve();
    const updated = await auth(
      api().patch(`/api/legal-entities/${legalEntityId}`),
    )
      .send({ freightInInventoryCost: false })
      .expect(200);
    expect(updated.body.freight_in_inventory_cost).toBe(false);

    const billId = await postBill([other.orderItemId], 5, {
      costType: 'PACKAGING',
      amount: 24,
    });
    expect((await pool(other.catalogItemId)).average).toBe('5.0000');
    expect(await bookings(billId)).toEqual([]);
  });
});
