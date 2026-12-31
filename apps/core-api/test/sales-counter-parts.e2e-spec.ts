import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { NotificationEventType, TenantMemberRole } from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { waitForBlockedLock } from './helpers/pg-lock-wait.js';
import {
  activateTestSite,
  createRoleBearer,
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

describe('Parts counter orders for customers (AUT-4512, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let token: string;
  let siteId: string;
  let itemId: string;
  let vendorId: string;
  let mailCustomerId: string;
  let phoneCustomerId: string;

  const tenantPrisma = () => createTenantAwarePrisma(prisma, tenant.tenantId);
  const call = (
    method: 'get' | 'post' | 'patch',
    path: string,
    bearer = token,
  ) =>
    request(app.getHttpServer())
      [method](`/api${path}`)
      .set('Authorization', `Bearer ${bearer}`);

  async function confirmedOrder(
    customerId: string,
    quantity: number,
    catalogItemId = itemId,
  ) {
    const created = await call('post', '/sales-orders')
      .send({
        customer_id: customerId,
        items: [
          {
            catalog_item_id: catalogItemId,
            description: 'Wischerblatt',
            quantity,
            unit_price: 20,
            tax_rate: 20,
          },
        ],
      })
      .expect(201);
    const orderId = created.body.id as string;
    await call('patch', `/sales-orders/${orderId}`)
      .send({ status: 'CONFIRMED' })
      .expect(200);
    return { orderId, lineId: created.body.items[0].id as string };
  }

  const status = async (orderId: string) =>
    (await call('get', `/counter-parts/orders/${orderId}`).expect(200)).body;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    tenant = await createTestTenant(prisma, 'aut4512');
    token = createTestAuthToken(app.get(AuthService), tenant);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    await activateTestSite(prisma, tenant, siteId);
    const db = tenantPrisma();
    await seedReadySellerAndAccountingProfile(db, tenant.tenantId);
    itemId = (
      await db.catalogItem.create({
        data: {
          tenant_id: tenant.tenantId,
          sku: 'WB-4512',
          name: 'Wischerblatt',
          cost_price: 8,
          retail_price: 20,
        },
      })
    ).id;
    vendorId = (
      await db.vendor.create({
        data: {
          tenant_id: tenant.tenantId,
          name: 'Counter Vendor',
          email: 'counter@vendor.test',
          account_number: 'CNT001',
        },
      })
    ).id;
    const customer = async (data: Record<string, unknown>) =>
      (
        await db.customer.create({
          data: {
            tenant_id: tenant.tenantId,
            type: 'PRIVATE',
            first_name: 'Erika',
            last_name: 'Musterfrau',
            ...data,
          },
        })
      ).id;
    mailCustomerId = (await seedInvoiceReadyCustomer(db, tenant.tenantId)).id;
    await db.customer.update({
      where: { id: mailCustomerId },
      data: { email: 'erika@example.com', contact_email_ok: true },
    });
    phoneCustomerId = await customer({
      last_name: 'Telefon',
      phone: '+43 660 0000000',
    });
  });

  afterAll(async () => {
    await teardownTestSuite(app, prisma, tenant);
  });

  it('WHEN two customers lack a part THEN one supplier order is received, reserved, e-mailed once and invoiced', async () => {
    const first = await confirmedOrder(mailCustomerId, 2);
    const second = await confirmedOrder(phoneCustomerId, 1);

    const demand = (await call('get', '/counter-parts/demand').expect(200))
      .body;
    expect(
      demand.map((line: { shortageQuantity: string }) => line.shortageQuantity),
    ).toEqual(['2', '1']);
    // Whoever orders needs the price: the order dialog fills the cost from this hint.
    const sales = await createRoleBearer(
      app,
      prisma,
      tenant,
      siteId,
      TenantMemberRole.SALES,
    );
    const seenBySales = await call(
      'get',
      '/counter-parts/demand',
      sales,
    ).expect(200);
    expect(
      seenBySales.body.map((line: { suggestedUnitCost: string | null }) =>
        Number(line.suggestedUnitCost),
      ),
    ).toEqual([8, 8]);

    const ordered = await call('post', '/counter-parts/supplier-orders')
      .send({
        vendorId,
        lines: [
          { salesOrderItemId: first.lineId, unitCost: 8 },
          { salesOrderItemId: second.lineId },
        ],
      })
      .expect(201);
    const poId = ordered.body.purchaseOrderId as string;
    // What is on order is no demand any more, so it cannot be bought twice.
    expect((await call('get', '/counter-parts/demand')).body).toEqual([]);
    await call('post', '/counter-parts/supplier-orders')
      .send({ vendorId, lines: [{ salesOrderItemId: first.lineId }] })
      .expect(422);

    await call('post', `/purchase-orders/${poId}/mark-as-sent`).expect(200);
    const po = (await call('get', `/purchase-orders/${poId}`).expect(200)).body;
    const poLine = (salesOrderId: string) =>
      po.items.find(
        (item: { sales_link: { salesOrderId: string } }) =>
          item.sales_link.salesOrderId === salesOrderId,
      );
    expect(poLine(first.orderId).sales_link.customerName).not.toBe('');

    // Partial receipt: one of two is here, one is still missing.
    await call('post', `/purchase-orders/${poId}/receive`)
      .send({ items: [{ itemId: poLine(first.orderId).id, quantity: 1 }] })
      .expect(201);
    expect(await status(first.orderId)).toMatchObject({
      everythingThere: false,
      lines: [{ state: 'ORDERED', readyQuantity: '1', missingQuantity: '1' }],
    });

    await call('post', `/purchase-orders/${poId}/receive`)
      .send({
        items: [
          { itemId: poLine(first.orderId).id, quantity: 1 },
          { itemId: poLine(second.orderId).id, quantity: 1 },
        ],
      })
      .expect(201);
    const ready = await status(first.orderId);
    expect(ready).toMatchObject({
      everythingThere: true,
      canEmail: true,
      emailSentAt: null,
      lines: [{ state: 'READY', readyQuantity: '2', missingQuantity: '0' }],
    });
    expect(ready.lines[0].storagePlace).toContain('KOM');

    // A second clerk finds no free stock: all three units are reserved.
    const stocks = await tenantPrisma().inventoryStock.findMany({
      where: { catalog_item_id: itemId },
    });
    expect(
      stocks.reduce(
        (sum, row) =>
          sum + Number(row.quantity_on_hand) - Number(row.quantity_reserved),
        0,
      ),
    ).toBe(0);
    const walkIn = await confirmedOrder(mailCustomerId, 1);
    expect(
      (await call('get', '/counter-parts/demand')).body.map(
        (line: { salesOrderId: string }) => line.salesOrderId,
      ),
    ).toEqual([walkIn.orderId]);

    await call(
      'post',
      `/counter-parts/orders/${first.orderId}/pickup-email`,
    ).expect(200);
    const again = await call(
      'post',
      `/counter-parts/orders/${first.orderId}/pickup-email`,
    ).expect(200);
    expect(again.body.emailSentAt).not.toBeNull();
    expect(
      await tenantPrisma().notificationOutbox.count({
        where: {
          event_type: NotificationEventType.SALES_ORDER_PICKUP_READY,
          source_entity_id: first.orderId,
        },
      }),
    ).toBe(1);

    // A mail that will not go out reads as failed, and asking again still queues no second one.
    await tenantPrisma().notificationOutbox.updateMany({
      where: { source_entity_id: first.orderId },
      data: { status: 'FAILED' },
    });
    const failed = await call(
      'post',
      `/counter-parts/orders/${first.orderId}/pickup-email`,
    ).expect(200);
    expect(failed.body).toMatchObject({
      emailSentAt: null,
      emailFailed: true,
    });
    expect(
      await tenantPrisma().notificationOutbox.count({
        where: { source_entity_id: first.orderId },
      }),
    ).toBe(1);

    // Without a usable address the phone number is shown and nothing is sent.
    expect(await status(second.orderId)).toMatchObject({
      canEmail: false,
      phone: '+43 660 0000000',
    });
    await call(
      'post',
      `/counter-parts/orders/${second.orderId}/pickup-email`,
    ).expect(422);

    const pickups = (await call('get', '/counter-parts/pickups').expect(200))
      .body;
    expect(
      pickups.map((row: { salesOrderId: string }) => row.salesOrderId).sort(),
    ).toEqual([first.orderId, second.orderId].sort());
    expect(pickups[0]).toMatchObject({ daysWaiting: 0, overdue: false });

    // The invoice takes over the lines and the reserved part; nothing is typed again.
    const draft = await call(
      'post',
      `/sales-orders/${first.orderId}/create-invoice`,
    )
      .send({})
      .expect(201);
    const done = await request(app.getHttpServer())
      .put(`/api/sales/invoices/${draft.body.id}/finalize`)
      .set('Authorization', `Bearer ${token}`);
    expect(done.status).toBe(200);
    expect(await status(first.orderId)).toMatchObject({
      everythingThere: false,
      lines: [{ state: 'COLLECTED' }],
    });
  });

  it('WHEN the order has a draft invoice THEN the arriving part is still reserved for it', async () => {
    const part = await tenantPrisma().catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: 'WB-4512-D',
        name: 'Wischerarm',
        cost_price: 5,
        retail_price: 12,
      },
    });
    const order = await confirmedOrder(mailCustomerId, 2, part.id);
    const ordered = await call('post', '/counter-parts/supplier-orders')
      .send({ vendorId, lines: [{ salesOrderItemId: order.lineId }] })
      .expect(201);
    const poId = ordered.body.purchaseOrderId as string;
    const draft = await call(
      'post',
      `/sales-orders/${order.orderId}/create-invoice`,
    )
      .send({})
      .expect(201);
    await call('post', `/purchase-orders/${poId}/mark-as-sent`).expect(200);
    const po = (await call('get', `/purchase-orders/${poId}`).expect(200)).body;

    await call('post', `/purchase-orders/${poId}/receive`)
      .send({ items: [{ itemId: po.items[0].id, quantity: 2 }] })
      .expect(201);

    expect(await status(order.orderId)).toMatchObject({
      everythingThere: true,
      lines: [{ state: 'READY', readyQuantity: '2', missingQuantity: '0' }],
    });
    const stocks = await tenantPrisma().inventoryStock.findMany({
      where: { catalog_item_id: part.id },
    });
    expect(
      stocks.reduce(
        (sum, row) =>
          sum + Number(row.quantity_on_hand) - Number(row.quantity_reserved),
        0,
      ),
    ).toBe(0);
    const pickups = (await call('get', '/counter-parts/pickups').expect(200))
      .body;
    expect(pickups).toContainEqual(
      expect.objectContaining({ salesOrderId: order.orderId }),
    );

    const done = await request(app.getHttpServer())
      .put(`/api/sales/invoices/${draft.body.id}/finalize`)
      .set('Authorization', `Bearer ${token}`);
    expect(done.status).toBe(200);
    expect(await status(order.orderId)).toMatchObject({
      lines: [{ state: 'COLLECTED' }],
    });
  });

  /** A confirmed order for two of a fresh article, all of it on a sent supplier order. */
  const orderedFromSupplier = async () => {
    const part = await tenantPrisma().catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `WB-4530-${randomUUID().slice(0, 8)}`,
        name: 'Wischermotor',
        cost_price: 5,
        retail_price: 12,
      },
    });
    const order = await confirmedOrder(mailCustomerId, 2, part.id);
    const ordered = await call('post', '/counter-parts/supplier-orders')
      .send({ vendorId, lines: [{ salesOrderItemId: order.lineId }] })
      .expect(201);
    const poId = ordered.body.purchaseOrderId as string;
    await call('post', `/purchase-orders/${poId}/mark-as-sent`).expect(200);
    const po = (await call('get', `/purchase-orders/${poId}`).expect(200)).body;
    const receive = () =>
      call('post', `/purchase-orders/${poId}/receive`)
        .send({ items: [{ itemId: po.items[0].id, quantity: 2 }] })
        .expect(201);
    return { ...order, partId: part.id, receive };
  };

  /** Only the state counts here; the handover itself is tested in sales-delivery.e2e-spec.ts. */
  const setDelivered = (orderId: string) =>
    tenantPrisma().salesOrder.update({
      where: { id: orderId },
      data: { status: 'DELIVERED' },
      select: { id: true },
    });

  it('WHEN the ordered part arrives after the handover THEN it stays free and the line reads as collected (AUT-4530)', async () => {
    const order = await orderedFromSupplier();
    expect(await status(order.orderId)).toMatchObject({
      lines: [{ state: 'ORDERED', missingQuantity: '2' }],
    });
    await setDelivered(order.orderId);
    const collected = {
      everythingThere: false,
      lines: [{ state: 'COLLECTED', missingQuantity: '0' }],
    };
    expect(await status(order.orderId)).toMatchObject(collected);

    await order.receive();

    expect(
      await tenantPrisma().salesOrderItemPick.count({
        where: { sales_order_item_id: order.lineId },
      }),
    ).toBe(0);
    const stocks = await tenantPrisma().inventoryStock.findMany({
      where: { catalog_item_id: order.partId },
    });
    const total = (key: 'quantity_on_hand' | 'quantity_reserved') =>
      stocks.reduce((sum, row) => sum + Number(row[key]), 0);
    expect(total('quantity_on_hand')).toBe(2);
    expect(total('quantity_reserved')).toBe(0);
    expect(await status(order.orderId)).toMatchObject(collected);
  });

  it('WHEN the order is handed over THEN no pickup e-mail goes out, even with parts set aside (AUT-4530)', async () => {
    const order = await orderedFromSupplier();
    await order.receive();
    // Without the state DELIVERED this order would be ready for the e-mail.
    expect(await status(order.orderId)).toMatchObject({
      everythingThere: true,
      canEmail: true,
    });
    await setDelivered(order.orderId);

    expect(await status(order.orderId)).toMatchObject({
      everythingThere: false,
      lines: [{ state: 'COLLECTED', missingQuantity: '0' }],
    });
    const refused = await call(
      'post',
      `/counter-parts/orders/${order.orderId}/pickup-email`,
    ).expect(409);
    expect(refused.body.code).toBe('SALES_PICKUP_NOT_READY');
    expect(
      await tenantPrisma().notificationOutbox.count({
        where: { source_entity_id: order.orderId },
      }),
    ).toBe(0);
  });

  it('WHEN the order of an ordered part is cancelled THEN the clerk decides, and the supplier order can be cancelled', async () => {
    const order = await confirmedOrder(mailCustomerId, 5);
    const ordered = await call('post', '/counter-parts/supplier-orders')
      .send({ vendorId, lines: [{ salesOrderItemId: order.lineId }] })
      .expect(201);
    await call('post', `/sales-orders/${order.orderId}/cancel`)
      .send({ reason: 'Kunde storniert' })
      .expect(200);

    const { cancellations } = await status(order.orderId);
    expect(cancellations).toHaveLength(1);
    await call(
      'post',
      `/counter-parts/cancellations/${cancellations[0].purchaseOrderItemId}`,
    )
      .send({ decision: 'CANCEL_ORDER' })
      .expect(204);
    expect((await status(order.orderId)).cancellations).toEqual([]);
    // The draft held only this line, so it is gone with it.
    await call(
      'get',
      `/purchase-orders/${ordered.body.purchaseOrderId}`,
    ).expect(404);
  });

  it.each([
    { name: 'stays a draft', sent: false, status: 204 },
    { name: 'is sent', sent: true, status: 409 },
  ])(
    'WHEN the supplier order $name while the clerk cancels the part THEN the clerk waits without holding the line and gets $status',
    async ({ sent, status: expected }) => {
      const order = await confirmedOrder(mailCustomerId, 5);
      const ordered = await call('post', '/counter-parts/supplier-orders')
        .send({ vendorId, lines: [{ salesOrderItemId: order.lineId }] })
        .expect(201);
      const poId = ordered.body.purchaseOrderId as string;
      await call('post', `/sales-orders/${order.orderId}/cancel`)
        .send({ reason: 'Kunde storniert' })
        .expect(200);
      const { cancellations } = await status(order.orderId);
      const poItemId = cancellations[0].purchaseOrderItemId as string;

      // Sending locks the header, then the lines. `NOWAIT` instead of a deadlock: it fails at once when the waiting
      // clerk already holds the line.
      let pending: Promise<request.Response> | undefined;
      await tenantPrisma().$transaction(
        async (tx) => {
          await tx.$queryRaw`
          SELECT id FROM purchase_orders
          WHERE tenant_id = ${tenant.tenantId} AND id = ${poId}
          FOR UPDATE`;
          pending = call('post', `/counter-parts/cancellations/${poItemId}`)
            .send({ decision: 'CANCEL_ORDER' })
            .then((response) => response);
          await waitForBlockedLock(prisma);
          await tx.$queryRaw`
          SELECT id FROM purchase_order_items
          WHERE tenant_id = ${tenant.tenantId} AND id = ${poItemId}
          FOR UPDATE NOWAIT`;
          if (sent) {
            await tx.purchaseOrder.update({
              where: { id: poId },
              data: { status: 'SENT', sent_at: new Date() },
            });
          }
        },
        { timeout: 20_000 },
      );

      const response = await pending!;
      expect(response.status).toBe(expected);
      const line = await tenantPrisma().purchaseOrderItem.findFirst({
        where: { id: poItemId },
      });
      if (sent) {
        // The supplier knows of it: nothing is decided, the clerk has to request the cancellation.
        expect(response.body.code).toBe('SALES_PART_CANCEL_REQUEST_NEEDED');
        expect(line).toMatchObject({ sales_cancel_decision: null });
      } else {
        expect(line).toBeNull();
      }
    },
    30_000,
  );

  it('WHEN an ordered line gets another article THEN the clerk is asked and the receipt reserves nothing', async () => {
    const other = await tenantPrisma().catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: 'WB-4512-B',
        name: 'Wischerblatt hinten',
        cost_price: 5,
        retail_price: 12,
      },
    });
    const order = await confirmedOrder(mailCustomerId, 4);
    const ordered = await call('post', '/counter-parts/supplier-orders')
      .send({ vendorId, lines: [{ salesOrderItemId: order.lineId }] })
      .expect(201);
    const poId = ordered.body.purchaseOrderId as string;
    await call('patch', `/sales-orders/${order.orderId}`)
      .send({
        items: [
          {
            id: order.lineId,
            catalog_item_id: other.id,
            description: 'Wischerblatt hinten',
            quantity: 4,
            unit_price: 12,
            tax_rate: 20,
          },
        ],
      })
      .expect(200);

    expect((await status(order.orderId)).cancellations).toHaveLength(1);
    const demand = (await call('get', '/counter-parts/demand').expect(200))
      .body;
    expect(demand).toContainEqual(
      expect.objectContaining({
        salesOrderId: order.orderId,
        catalogItemId: other.id,
        shortageQuantity: '4',
      }),
    );

    await call('post', `/purchase-orders/${poId}/mark-as-sent`).expect(200);
    const po = (await call('get', `/purchase-orders/${poId}`).expect(200)).body;
    expect(po.items[0].sales_link.lineCancelled).toBe(true);
    await call('post', `/purchase-orders/${poId}/receive`)
      .send({ items: [{ itemId: po.items[0].id, quantity: 4 }] })
      .expect(201);
    expect(
      await tenantPrisma().salesOrderItemPick.count({
        where: { sales_order_item_id: order.lineId },
      }),
    ).toBe(0);
  });

  it('WHEN the supplier lacks the brand of the part THEN ordering warns and works once confirmed (AUT-4351)', async () => {
    const db = tenantPrisma();
    const [assigned, other] = await Promise.all(
      ['Assigned 4351', 'Other 4351'].map((name) =>
        db.brand.create({
          data: {
            tenant_id: tenant.tenantId,
            name,
            normalized_name: name.toLowerCase(),
            isPartManufacturer: true,
          },
        }),
      ),
    );
    const restricted = await db.vendor.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Brand Vendor',
        email: 'brand@vendor.test',
        account_number: 'CNT4351',
        supportedBrands: { connect: { id: assigned.id } },
      },
    });
    const part = await db.catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: 'WB-4351',
        name: 'Wischerblatt Fremdmarke',
        cost_price: 5,
        retail_price: 12,
        brand_id: other.id,
      },
    });
    const order = await confirmedOrder(mailCustomerId, 1, part.id);
    const body = {
      vendorId: restricted.id,
      lines: [{ salesOrderItemId: order.lineId }],
    };

    const warned = await call('post', '/counter-parts/supplier-orders')
      .send(body)
      .expect(400);
    expect(warned.body.code).toBe('VENDOR_BRAND_NOT_SUPPORTED');
    await call('post', '/counter-parts/supplier-orders')
      .send({ ...body, confirmOtherBrands: true })
      .expect(201);
  });

  it('WHEN a technician opens the counter routes THEN ordering and e-mail are refused', async () => {
    const tech = await createRoleBearer(
      app,
      prisma,
      tenant,
      siteId,
      TenantMemberRole.TECH,
    );
    await call('get', '/counter-parts/demand', tech).expect(403);
    await call('get', '/counter-parts/pickups', tech).expect(403);
    await call('get', `/counter-parts/orders/${itemId}`, tech).expect(403);
    await call('post', '/counter-parts/supplier-orders', tech)
      .send({ vendorId, lines: [] })
      .expect(403);
    await call(
      'post',
      `/counter-parts/orders/${itemId}/pickup-email`,
      tech,
    ).expect(403);
    await call('post', `/counter-parts/cancellations/${itemId}`, tech)
      .send({ decision: 'KEEP_STOCK' })
      .expect(403);
  });
});
