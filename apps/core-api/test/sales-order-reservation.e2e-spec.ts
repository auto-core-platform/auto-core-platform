import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { TransactionType } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { AtpService } from '../src/inventory/atp.service.js';
import { LedgerService } from '../src/inventory/ledger.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SalesPickService } from '../src/sales/sales-order/sales-pick.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  createPickBin,
  createStockedPart,
  salesPickFixtures,
} from './helpers/sales-pick-fixtures.js';
import {
  activateTestSite,
  runInTestSession,
  teardownTestSuite,
} from './helpers/role-session.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';

describe('Confirmed sales orders reserve their stock (AUT-3363, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ledger: LedgerService;
  let picks: SalesPickService;
  let atp: AtpService;
  let tenant: TestTenantResult;
  let token: string;
  let siteId: string;
  let bin: string;
  let itemId = '';
  let customerId: string;

  const tenantPrisma = () => createTenantAwarePrisma(prisma, tenant.tenantId);
  const inSession = <T>(fn: () => T) => runInTestSession(tenant, siteId, fn);
  const http = (
    method: 'post' | 'patch' | 'put' | 'get' | 'delete',
    path: string,
  ) =>
    request(app.getHttpServer())
      [method](`/api${path}`)
      .set('Authorization', `Bearer ${token}`);

  const { stockAt, createOrder } = salesPickFixtures({
    tenantPrisma,
    siteId: () => siteId,
    itemId: () => itemId,
    customerId: () => customerId,
    post: (path) => http('post', path),
  });

  const setStatus = (orderId: string, status: string) =>
    http('patch', `/sales-orders/${orderId}`).send({ status });

  const stockedPart = () =>
    createStockedPart({
      tenantPrisma: tenantPrisma(),
      tenantId: tenant.tenantId,
      ledger,
      inSession,
      binId: bin,
      skuPrefix: 'AUT3363',
    });

  /** An order for all 5 units on the shelf ("the last ones"). */
  async function confirmedOrder(quantity = 5) {
    const order = await createOrder(quantity);
    await setStatus(order.orderId, 'CONFIRMED').expect(200);
    return { orderId: order.orderId, lineId: order.itemIds[0] };
  }

  const line = (id: string, quantity: number) => ({
    id,
    catalog_item_id: itemId,
    description: 'Pick part',
    quantity,
    unit_price: 10,
    tax_rate: 20,
  });

  const siteStock = async () => {
    const res = await http(
      'get',
      `/inventory/stock-at-site?siteId=${siteId}&itemIds=${itemId}`,
    ).expect(200);
    return res.body[0] as {
      quantity_available: number;
      sales_holds: { order_id: string; quantity: number }[];
    };
  };

  const held = async (lineId: string) => {
    const rows = await tenantPrisma().salesOrderItemReservation.findMany({
      where: { sales_order_item_id: lineId },
    });
    return rows.reduce((sum, row) => sum + Number(row.quantity), 0);
  };

  const reconcile = () =>
    inSession(async () => {
      const stock = await tenantPrisma().inventoryStock.findFirstOrThrow({
        where: { catalog_item_id: itemId, location_id: bin },
      });
      await atp.reconcileStock(stock.id);
    });

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    ledger = app.get(LedgerService);
    picks = app.get(SalesPickService);
    atp = app.get(AtpService);
    tenant = await createTestTenant(prisma, 'aut3363');
    token = createTestAuthToken(app.get(AuthService), tenant);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    await activateTestSite(prisma, tenant, siteId);
    bin = await createPickBin(tenantPrisma(), tenant.tenantId, siteId, 'R-12');
    await seedReadySellerAndAccountingProfile(tenantPrisma(), tenant.tenantId);
    customerId = (
      await seedInvoiceReadyCustomer(tenantPrisma(), tenant.tenantId)
    ).id;
  });

  afterAll(async () => {
    await teardownTestSuite(app, prisma, tenant);
  });

  beforeEach(async () => {
    itemId = await stockedPart();
  });

  it('reserves nothing for a draft and everything from "confirmed" on', async () => {
    const draft = await createOrder(5);
    expect(await stockAt(bin)).toEqual({ onHand: 5, reserved: 0 });
    expect((await siteStock()).quantity_available).toBe(5);

    await setStatus(draft.orderId, 'CONFIRMED').expect(200);

    expect(await stockAt(bin)).toEqual({ onHand: 5, reserved: 5 });
    const stock = await siteStock();
    expect(stock.quantity_available).toBe(0);
    expect(stock.sales_holds).toEqual([
      expect.objectContaining({ order_id: draft.orderId, quantity: 5 }),
    ]);
    const detail = await http('get', `/sales-orders/${draft.orderId}`).expect(
      200,
    );
    expect(detail.body.items[0].reserved_quantity).toBe('5');
    await reconcile();
  });

  it('keeps the reservation to its own site', async () => {
    const legalEntity = await tenantPrisma().legalEntity.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
    });
    const other = await tenantPrisma().site.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: legalEntity.id,
        code: `S-${itemId.slice(0, 6)}`,
        name: 'Other site',
        timezone: 'Europe/Vienna',
        slot_minutes: 30,
        holiday_country_iso: 'AT',
        is_active: true,
      },
    });
    await confirmedOrder();

    const res = await http(
      'get',
      `/inventory/stock-at-site?siteId=${other.id}&itemIds=${itemId}`,
    ).expect(200);

    expect(res.body[0]).toMatchObject({
      quantity_available: 0,
      sales_holds: [],
    });
  });

  it('gives the last units to exactly one of two simultaneous confirmations', async () => {
    const first = await createOrder(5);
    const second = await createOrder(5);

    const answers = await Promise.all([
      setStatus(first.orderId, 'CONFIRMED'),
      setStatus(second.orderId, 'CONFIRMED'),
    ]);

    expect(answers.map((res) => res.status)).toEqual([200, 200]);
    expect(await stockAt(bin)).toEqual({ onHand: 5, reserved: 5 });
    expect(
      [await held(first.itemIds[0]), await held(second.itemIds[0])].sort(),
    ).toEqual([0, 5]);
    await reconcile();
  });

  it('frees the stock on cancel', async () => {
    const order = await confirmedOrder();

    await http('post', `/sales-orders/${order.orderId}/cancel`)
      .send({ reason: 'Customer withdrew' })
      .expect(200);

    expect(await stockAt(bin)).toEqual({ onHand: 5, reserved: 0 });
    expect((await siteStock()).sales_holds).toEqual([]);
  });

  it('follows the line quantity and frees a removed line', async () => {
    const created = await createOrder(3, 1);
    await setStatus(created.orderId, 'CONFIRMED').expect(200);
    const [first, second] = created.itemIds;
    expect(await stockAt(bin)).toEqual({ onHand: 5, reserved: 4 });

    await http('patch', `/sales-orders/${created.orderId}`)
      .send({ items: [line(first, 1), line(second, 1)] })
      .expect(200);
    expect(await stockAt(bin)).toEqual({ onHand: 5, reserved: 2 });

    await http('patch', `/sales-orders/${created.orderId}`)
      .send({ items: [line(second, 1)] })
      .expect(200);
    expect(await stockAt(bin)).toEqual({ onHand: 5, reserved: 1 });
    await reconcile();
  });

  it('keeps the units for the order while they are picked and put back', async () => {
    const order = await confirmedOrder();
    await inSession(() =>
      picks.pick({
        orderId: order.orderId,
        itemId: order.lineId,
        quantity: 2,
      }),
    );
    expect(await stockAt(bin)).toEqual({ onHand: 3, reserved: 3 });
    expect((await siteStock()).quantity_available).toBe(0);

    await http('post', `/sales-orders/${order.orderId}/release-picks`)
      .send({})
      .expect(201);

    expect(await stockAt(bin)).toEqual({ onHand: 5, reserved: 5 });
    await reconcile();
  });

  it('keeps the books straight when a pick runs alongside the cancel', async () => {
    const order = await confirmedOrder(3);
    const other = await confirmedOrder(2);

    const [, cancel] = await Promise.allSettled([
      inSession(() =>
        picks.pick({
          orderId: order.orderId,
          itemId: order.lineId,
          quantity: 2,
        }),
      ),
      http('post', `/sales-orders/${order.orderId}/cancel`)
        .send({ reason: 'Customer withdrew' })
        .expect(200),
    ]);

    // The pick may win (and is put back) or find the order cancelled; the cancel holds either way.
    expect(cancel.status).toBe('fulfilled');
    expect(await stockAt(bin)).toEqual({ onHand: 5, reserved: 2 });
    expect(await held(order.lineId)).toBe(0);
    expect(await held(other.lineId)).toBe(2);
    await reconcile();
  });

  it('lets two people pick two lines of one order at the same time', async () => {
    const created = await createOrder(3, 1);
    await setStatus(created.orderId, 'CONFIRMED').expect(200);

    await Promise.all(
      created.itemIds.map((lineId) =>
        inSession(() =>
          picks.pick({
            orderId: created.orderId,
            itemId: lineId,
            quantity: 1,
          }),
        ),
      ),
    );

    // Two picked onto KOM, the other two still held on the shelf.
    expect(await stockAt(bin)).toEqual({ onHand: 3, reserved: 2 });
    await reconcile();
  });

  it('receives the part for one line while another line of the order is picked', async () => {
    const bought = await stockedPart();
    const vendor = await tenantPrisma().vendor.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Counter Vendor',
        email: 'counter@vendor.test',
        account_number: `V-${bought.slice(0, 8)}`,
      },
    });
    const created = await http('post', '/sales-orders')
      .send({
        customer_id: customerId,
        items: [
          { ...line('', 2), id: undefined },
          { ...line('', 7), id: undefined, catalog_item_id: bought },
        ],
      })
      .expect(201);
    const orderId = created.body.id as string;
    const [shelfLine, boughtLine] = (
      created.body.items as { id: string }[]
    ).map((item) => item.id);
    await setStatus(orderId, 'CONFIRMED').expect(200);
    const ordered = await http('post', '/counter-parts/supplier-orders')
      .send({
        vendorId: vendor.id,
        lines: [{ salesOrderItemId: boughtLine, unitCost: 4 }],
      })
      .expect(201);
    const poId = ordered.body.purchaseOrderId as string;
    await http('post', `/purchase-orders/${poId}/mark-as-sent`).expect(200);
    const po = await http('get', `/purchase-orders/${poId}`).expect(200);

    await Promise.all([
      http('post', `/purchase-orders/${poId}/receive`)
        .send({ items: [{ itemId: po.body.items[0].id, quantity: 2 }] })
        .expect(201),
      inSession(() => picks.pick({ orderId, itemId: shelfLine, quantity: 1 })),
    ]);

    // 5 were held on the shelf and 2 arrived for the order: every unit of the line is now held or set aside.
    expect(await held(boughtLine)).toBe(5);
    expect(await held(shelfLine)).toBe(1);
    await reconcile();
  });

  it('receives an article while an order with it is being confirmed', async () => {
    const vendor = await tenantPrisma().vendor.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Stock Vendor',
        email: 'stock@vendor.test',
        account_number: `V-${itemId.slice(0, 8)}`,
      },
    });
    const po = await http('post', '/purchase-orders')
      .send({
        vendorId: vendor.id,
        items: [{ catalogItemId: itemId, quantity: 2, unitCost: 4 }],
      })
      .expect(201);
    await http('post', `/purchase-orders/${po.body.id}/mark-as-sent`).expect(
      200,
    );
    const order = await createOrder(3);

    // The receipt changes the purchase order's status, the confirmation holds the site.
    await Promise.all([
      http('post', `/purchase-orders/${po.body.id}/receive`)
        .send({ items: [{ itemId: po.body.items[0].id, quantity: 2 }] })
        .expect(201),
      setStatus(order.orderId, 'CONFIRMED').expect(200),
    ]);

    expect(await held(order.itemIds[0])).toBe(3);
    await reconcile();
  });

  it('books a delivery over two purchase orders while an order with both articles is being confirmed', async () => {
    const other = await stockedPart();
    const vendor = await tenantPrisma().vendor.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Delivery Vendor',
        email: 'delivery@vendor.test',
        account_number: `V-${other.slice(0, 8)}`,
      },
    });
    const orders: { orderId: string; itemId: string }[] = [];
    for (const catalogItemId of [itemId, other]) {
      const po = await http('post', '/purchase-orders')
        .send({
          vendorId: vendor.id,
          items: [{ catalogItemId, quantity: 2, unitCost: 4 }],
        })
        .expect(201);
      await http('post', `/purchase-orders/${po.body.id}/mark-as-sent`).expect(
        200,
      );
      orders.push({ orderId: po.body.id, itemId: po.body.items[0].id });
    }
    const created = await http('post', '/sales-orders')
      .send({
        customer_id: customerId,
        items: [
          { ...line('', 3), id: undefined },
          { ...line('', 3), id: undefined, catalog_item_id: other },
        ],
      })
      .expect(201);
    const [first, second] = (created.body.items as { id: string }[]).map(
      (item) => item.id,
    );

    await Promise.all([
      http('post', '/purchase-deliveries')
        .send({
          vendorId: vendor.id,
          orders: orders.map((order) => ({
            orderId: order.orderId,
            items: [{ itemId: order.itemId, quantity: 2 }],
          })),
        })
        .expect(201),
      setStatus(created.body.id as string, 'CONFIRMED').expect(200),
    ]);

    expect(await held(first)).toBe(3);
    expect(await held(second)).toBe(3);
    await reconcile();
  });

  it('lets a pick run alongside another order confirming an article that lies in two bins', async () => {
    const second = await createPickBin(
      tenantPrisma(),
      tenant.tenantId,
      siteId,
      `R-${itemId.slice(0, 6)}`,
    );
    await inSession(() =>
      ledger.recordTransactions([
        {
          itemId,
          locationId: second,
          quantity: 5,
          type: TransactionType.PURCHASE_RECEIPT,
          referenceId: `AUT3363-${randomUUID()}`,
          costBasis: 4.5,
        },
      ]),
    );
    const order = await confirmedOrder(3);
    const other = await createOrder(4);

    await Promise.all([
      inSession(() =>
        picks.pick({
          orderId: order.orderId,
          itemId: order.lineId,
          quantity: 1,
        }),
      ),
      setStatus(other.orderId, 'CONFIRMED').expect(200),
    ]);

    expect(await held(order.lineId)).toBe(2);
    expect(await held(other.itemIds[0])).toBe(4);
    await reconcile();
  });

  it('consumes the reservation exactly once when the invoice is issued', async () => {
    const order = await confirmedOrder(3);
    const draft = await http(
      'post',
      `/sales-orders/${order.orderId}/create-invoice`,
    )
      .send()
      .expect(201);
    expect(await stockAt(bin)).toEqual({ onHand: 5, reserved: 3 });

    await http('put', `/sales/invoices/${draft.body.id}/finalize`)
      .send()
      .expect(200);

    expect(await stockAt(bin)).toEqual({ onHand: 2, reserved: 0 });
    expect(await held(order.lineId)).toBe(0);
    await reconcile();
  });

  it('refuses to issue the order that could not reserve', async () => {
    await confirmedOrder();
    const late = await confirmedOrder();
    const draft = await http(
      'post',
      `/sales-orders/${late.orderId}/create-invoice`,
    )
      .send()
      .expect(201);

    await http('put', `/sales/invoices/${draft.body.id}/finalize`)
      .send()
      .expect(409);

    expect(await stockAt(bin)).toEqual({ onHand: 5, reserved: 5 });
  });

  it('reserves for a draft order that gets an invoice draft and frees it when discarded', async () => {
    const order = await createOrder(5);
    const draft = await http(
      'post',
      `/sales-orders/${order.orderId}/create-invoice`,
    )
      .send()
      .expect(201);
    expect(await stockAt(bin)).toEqual({ onHand: 5, reserved: 5 });

    await http('delete', `/invoices/${draft.body.id}`).expect(200);

    expect(await stockAt(bin)).toEqual({ onHand: 5, reserved: 0 });
  });
});
