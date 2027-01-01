import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { LedgerService } from '../src/inventory/ledger.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { waitForBlockedLock } from './helpers/pg-lock-wait.js';
import { runInTestSession } from './helpers/role-session.js';
import {
  seedAcceptingWorld,
  seedArticle,
  seedPurchaseOrder,
  seedReservedLine,
  uniqueSuffix,
  type AcceptingWorld,
} from './helpers/scanner-accepting-fixtures.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTestAuthToken,
  type TestTenantResult,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('supplier replaces a part number (e2e, AUT-4581)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let world: AcceptingWorld;
  let other: TestTenantResult;
  let token: string;

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    prisma = app.get(PrismaService);
    world = await seedAcceptingWorld(app, prisma, 'part-replacement');
    other = await createTestTenant(prisma, 'part-replacement-other');
    token = createTestAuthToken(app.get(AuthService), world.tenant);
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, world.tenant.tenantId);
    await cleanupTestTenantGraph(prisma, other.tenantId);
    await teardownTestApp(app, prisma);
  });

  const api = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${token}` });

  const replace = (orderId: string, body: Record<string, unknown>) =>
    api()
      .post(`/api/purchase-orders/${orderId}/replacements`)
      .set(auth())
      .send({ source: 'SUPPLIER_CONFIRMATION', ...body });

  const oldLine = (itemId: string, quantity: number, expectedReplaced = 0) => ({
    itemId,
    quantity,
    expectedReplaced,
  });

  const receive = (orderId: string, items: Array<[string, number]>) =>
    api()
      .post(`/api/purchase-orders/${orderId}/receive`)
      .set(auth())
      .send({
        items: items.map(([itemId, quantity]) => ({ itemId, quantity })),
      })
      .expect(201);

  const linesOf = async (orderId: string) =>
    (await api().get(`/api/purchase-orders/${orderId}`).set(auth()).expect(200))
      .body as { status: string; items: Array<Record<string, any>> };

  const lineFor = async (orderId: string, catalogItemId: string) =>
    (await linesOf(orderId)).items.find(
      (item) => item.catalog_item_id === catalogItemId,
    )!;

  const stockOf = async (catalogItemId: string) =>
    (
      await world
        .tp()
        .inventoryStock.findMany({ where: { catalog_item_id: catalogItemId } })
    ).reduce((sum, row) => sum + Number(row.quantity_on_hand), 0);

  const successorOf = async (id: string) =>
    (await world.tp().catalogItem.findFirstOrThrow({ where: { id } }))
      .superseded_by_id;

  const jobLines = async (taskId: string) =>
    world.tp().workshopTaskLineItem.findMany({
      where: { workshop_task_id: taskId },
      include: { parts_reservations: { where: { detached_at: null } } },
      orderBy: { createdAt: 'asc' },
    });

  const taskOf = async (reservationLineId: string) =>
    world.tp().workshopTaskLineItem.findFirstOrThrow({
      where: { id: reservationLineId },
      include: { workshop_task: true },
    });

  const undo = (orderId: string, replacementId: string) =>
    api()
      .delete(`/api/purchase-orders/${orderId}/replacements/${replacementId}`)
      .set(auth());

  const reverseReceipt = async (orderId: string) => {
    const [receipt] = (
      await api()
        .get(`/api/purchase-orders/${orderId}/receipts`)
        .set(auth())
        .expect(200)
    ).body;
    await api()
      .post(`/api/purchase-orders/${orderId}/receipts/${receipt.id}/reverse`)
      .set(auth())
      .send({ reason: 'Falsch' })
      .expect(204);
  };

  const quantitiesOf = async (orderId: string) =>
    (await linesOf(orderId)).items.map((i) => [
      i.catalog_item_id,
      Number(i.quantity),
      Number(i.quantity_replaced),
    ]);

  /** A confirmed counter order for 2 × A (20.00 each) that a sent purchase order line waits for. */
  const orderForCounter = async () => {
    const a = await seedArticle(world);
    const b = await seedArticle(world);
    const tp = world.tp();
    const customer = await tp.customer.create({
      data: {
        tenant_id: world.tenant.tenantId,
        type: 'PRIVATE',
        first_name: 'Eva',
        last_name: 'Kunde',
      },
    });
    const sales = await tp.salesOrder.create({
      data: {
        tenant_id: world.tenant.tenantId,
        site_id: world.siteId,
        order_number: `SO-${uniqueSuffix()}`,
        customer_id: customer.id,
        status: 'CONFIRMED',
        total_amount: 40,
      },
    });
    const salesItem = await tp.salesOrderItem.create({
      data: {
        tenant_id: world.tenant.tenantId,
        sales_order_id: sales.id,
        catalog_item_id: a.id,
        description: 'Old part',
        quantity: 2,
        unit_price: 20,
        total: 40,
      },
    });
    const order = await seedPurchaseOrder(world, [
      { itemId: a.id, quantity: 2 },
    ]);
    await tp.purchaseOrderItem.update({
      where: { id: order.itemIds[0] },
      data: { sales_order_id: sales.id, sales_order_item_id: salesItem.id },
    });
    return { a, b, sales, salesItem, order };
  };

  const approveEstimate = async (workshopOrderId: string) => {
    const tp = world.tp();
    const estimate = await tp.workshopEstimate.create({
      data: {
        tenant_id: world.tenant.tenantId,
        site_id: world.siteId,
        workshop_order_id: workshopOrderId,
        estimate_number: `KV-${uniqueSuffix()}`,
        year: new Date().getUTCFullYear(),
      },
    });
    await tp.workshopEstimateVersion.create({
      data: {
        tenant_id: world.tenant.tenantId,
        estimate_id: estimate.id,
        version: 1,
        status: 'APPROVED',
      },
    });
  };

  /** A sent order for one part A that a workshop line waits for, at the given prices. */
  const orderForJob = async (
    quantity = 1,
    prices: { newRetail?: number; unitPrice?: number } = {},
  ) => {
    const a = await seedArticle(world);
    const b = await seedArticle(world);
    await world.tp().catalogItem.update({
      where: { id: b.id },
      data: { retail_price: prices.newRetail ?? 9 },
    });
    const order = await seedPurchaseOrder(world, [{ itemId: a.id, quantity }]);
    const job = await seedReservedLine(world, {
      partId: a.id,
      sku: a.sku,
      orderItemId: order.itemIds[0],
      quantity,
    });
    const line = await taskOf(job.reservation.workshop_task_line_item_id);
    if (prices.unitPrice !== undefined) {
      await world.tp().workshopTaskLineItem.update({
        where: { id: line.id },
        data: { unit_price: prices.unitPrice },
      });
    }
    return {
      a,
      b,
      order,
      job,
      line,
      taskId: line.workshop_task_id,
      workshopOrderId: line.workshop_task.workshop_order_id,
    };
  };

  it('1 A ordered, B confirmed and received: stock of B +1, A unchanged, the job holds B reserved', async () => {
    const { a, b, order, line, taskId } = await orderForJob();

    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 1)],
      newParts: [{ catalogItemId: b.id, quantity: 1, unitCost: 5 }],
    }).expect(201);

    const [jobLine] = await jobLines(taskId);
    expect(jobLine.id).toBe(line.id);
    expect(jobLine.catalog_item_id).toBe(b.id);
    expect(jobLine.item_no).toBe(b.sku);
    expect(jobLine.replaces_item_no).toBe(a.sku);

    const bLine = await lineFor(order.id, b.id);
    expect(bLine.replaces).toEqual([
      expect.objectContaining({ sku: a.sku, quantity: 1 }),
    ]);
    const stockA = await stockOf(a.id);
    await receive(order.id, [[bLine.id, 1]]);

    expect(await stockOf(b.id)).toBe(1);
    expect(await stockOf(a.id)).toBe(stockA);
    const [received] = await jobLines(taskId);
    expect(received.parts_reservations).toEqual([
      expect.objectContaining({
        purchase_order_item_id: bLine.id,
        status: 'STAGED',
      }),
    ]);
    expect((await linesOf(order.id)).status).toBe('COMPLETED');
  });

  it('10 ordered, 4 A and 6 B received: the order is complete with two stock bookings', async () => {
    const a = await seedArticle(world);
    const b = await seedArticle(world);
    const order = await seedPurchaseOrder(world, [
      { itemId: a.id, quantity: 10 },
    ]);

    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 6)],
      newParts: [{ catalogItemId: b.id, quantity: 6 }],
    }).expect(201);
    const bLine = await lineFor(order.id, b.id);
    await receive(order.id, [[order.itemIds[0], 4]]);
    expect((await linesOf(order.id)).status).toBe('PARTIAL');
    await receive(order.id, [[bLine.id, 6]]);

    const after = await linesOf(order.id);
    expect(after.status).toBe('COMPLETED');
    const oldA = after.items.find((i) => i.id === order.itemIds[0])!;
    expect([Number(oldA.quantity), Number(oldA.quantity_replaced)]).toEqual([
      4, 6,
    ]);
    expect(await stockOf(a.id)).toBe(4);
    expect(await stockOf(b.id)).toBe(6);
    expect(
      await world.tp().inventoryTransaction.count({
        where: { reference_id: order.number },
      }),
    ).toBe(2);
  });

  it('one A becomes B and C: the order completes only when both arrived', async () => {
    const a = await seedArticle(world);
    const b = await seedArticle(world);
    const c = await seedArticle(world);
    const order = await seedPurchaseOrder(world, [
      { itemId: a.id, quantity: 1 },
    ]);

    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 1)],
      newParts: [
        { catalogItemId: b.id, quantity: 1 },
        { catalogItemId: c.id, quantity: 4 },
      ],
    }).expect(201);
    await receive(order.id, [[(await lineFor(order.id, b.id)).id, 1]]);
    expect((await linesOf(order.id)).status).toBe('PARTIAL');
    await receive(order.id, [[(await lineFor(order.id, c.id)).id, 4]]);
    expect((await linesOf(order.id)).status).toBe('COMPLETED');
  });

  it('A and B become C: both old lines are done when C arrives', async () => {
    const a = await seedArticle(world);
    const b = await seedArticle(world);
    const c = await seedArticle(world);
    const order = await seedPurchaseOrder(world, [
      { itemId: a.id, quantity: 2 },
      { itemId: b.id, quantity: 2 },
    ]);

    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 2), oldLine(order.itemIds[1], 2)],
      newParts: [{ catalogItemId: c.id, quantity: 2 }],
    }).expect(201);
    const cLine = await lineFor(order.id, c.id);
    expect(cLine.replaces).toHaveLength(2);
    expect((await linesOf(order.id)).status).toBe('SENT');
    await receive(order.id, [[cLine.id, 2]]);

    expect((await linesOf(order.id)).status).toBe('COMPLETED');
  });

  it('a catalog chain A, B, C proposes C', async () => {
    const c = await seedArticle(world);
    const b = await seedArticle(world, { supersededById: c.id });
    const a = await seedArticle(world, { supersededById: b.id });
    const order = await seedPurchaseOrder(world, [
      { itemId: a.id, quantity: 1 },
    ]);

    const res = await api()
      .get(
        `/api/purchase-orders/${order.id}/items/${order.itemIds[0]}/replacement-preview`,
      )
      .set(auth())
      .expect(200);

    expect(res.body.successor).toEqual(
      expect.objectContaining({ catalogItemId: c.id, sku: c.sku }),
    );
    expect(res.body.match).toBeNull();
  });

  it('refuses to remember A to B while the catalog already says B to A', async () => {
    const a = await seedArticle(world);
    const b = await seedArticle(world, { supersededById: a.id });
    const order = await seedPurchaseOrder(world, [
      { itemId: a.id, quantity: 1 },
    ]);

    const res = await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 1)],
      newParts: [{ catalogItemId: b.id, quantity: 1 }],
      remember: true,
    }).expect(409);

    expect(res.body.code).toBe('PURCHASE_REPLACEMENT_CIRCLE');
    expect(await successorOf(a.id)).toBeNull();
    expect((await linesOf(order.id)).items).toHaveLength(1);
  });

  it('remembers the successor only when asked', async () => {
    const a = await seedArticle(world);
    const b = await seedArticle(world);
    const order = await seedPurchaseOrder(world, [
      { itemId: a.id, quantity: 2 },
    ]);
    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 1)],
      newParts: [{ catalogItemId: b.id, quantity: 1 }],
    }).expect(201);
    expect(await successorOf(a.id)).toBeNull();

    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 1, 1)],
      newParts: [{ catalogItemId: b.id, quantity: 1 }],
      remember: true,
    }).expect(201);
    expect(await successorOf(a.id)).toBe(b.id);
  });

  it('keeps an approved customer price of 80.00 and records the new list price of 95.00', async () => {
    const { b, order, taskId, workshopOrderId } = await orderForJob(1, {
      newRetail: 95,
      unitPrice: 80,
    });
    await approveEstimate(workshopOrderId);

    const preview = await api()
      .get(
        `/api/purchase-orders/${order.id}/items/${order.itemIds[0]}/replacement-preview`,
      )
      .set(auth())
      .expect(200);
    expect(preview.body.customer).toEqual(
      expect.objectContaining({ unitPrice: '80.00', approved: true }),
    );

    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 1)],
      newParts: [{ catalogItemId: b.id, quantity: 1 }],
      priceDecision: 'NEW',
    }).expect(201);

    const [jobLine] = await jobLines(taskId);
    expect(jobLine.unit_price.toFixed(2)).toBe('80.00');
    expect(jobLine.replacement_list_price!.toFixed(2)).toBe('95.00');
  });

  it('asks for a price without approval and never raises it silently', async () => {
    const { b, order, taskId } = await orderForJob(1, {
      newRetail: 95,
      unitPrice: 80,
    });
    const body = {
      oldLines: [oldLine(order.itemIds[0], 1)],
      newParts: [{ catalogItemId: b.id, quantity: 1 }],
    };

    const refused = await replace(order.id, body).expect(409);
    expect(refused.body.code).toBe(
      'PURCHASE_REPLACEMENT_PRICE_CHOICE_REQUIRED',
    );
    expect(refused.body.params).toEqual({
      oldPrice: '80.00',
      newPrice: '95.00',
    });
    expect((await linesOf(order.id)).items).toHaveLength(1);

    await replace(order.id, { ...body, priceDecision: 'NEW' }).expect(201);
    const [jobLine] = await jobLines(taskId);
    expect(jobLine.unit_price.toFixed(2)).toBe('95.00');
  });

  it('splits the job line when only part of the reserved units change', async () => {
    const { a, b, order, taskId } = await orderForJob(10);

    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 6)],
      newParts: [{ catalogItemId: b.id, quantity: 6 }],
    }).expect(201);

    const lines = await jobLines(taskId);
    expect(
      lines.map((l) => [l.item_no, Number(l.quantity), l.replaces_item_no]),
    ).toEqual([
      [a.sku, 4, null],
      [b.sku, 6, a.sku],
    ]);
    expect(lines.map((l) => Number(l.parts_reservations[0].quantity))).toEqual([
      4, 6,
    ]);
  });

  it('splits a EUR line discount with the units and gives it back on undo', async () => {
    const { b, order, taskId, line } = await orderForJob(10, {
      unitPrice: 20,
    });
    await world.tp().workshopTaskLineItem.update({
      where: { id: line.id },
      data: { line_discount_type: 'FLAT_AMOUNT', line_discount_value: 50 },
    });
    const discounts = async () =>
      (await jobLines(taskId)).map((l) => [
        Number(l.quantity),
        l.line_discount_value?.toFixed(2),
      ]);

    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 6)],
      newParts: [{ catalogItemId: b.id, quantity: 6 }],
    }).expect(201);
    expect(await discounts()).toEqual([
      [4, '20.00'],
      [6, '30.00'],
    ]);

    const bLine = await lineFor(order.id, b.id);
    await undo(order.id, bLine.replaces[0].replacementId).expect(204);

    expect(await discounts()).toEqual([[10, '50.00']]);
  });

  it('creates an unknown part from the supplier data after the old part', async () => {
    const a = await seedArticle(world);
    const order = await seedPurchaseOrder(world, [
      { itemId: a.id, quantity: 1 },
    ]);
    const sku = `NEW-${uniqueSuffix()}`;
    const body = {
      oldLines: [oldLine(order.itemIds[0], 1)],
      newParts: [{ sku, quantity: 1, unitCost: 3 }],
    };
    const missing = await replace(order.id, body).expect(400);
    expect(missing.body.code).toBe('PURCHASE_REPLACEMENT_PART_INCOMPLETE');

    await replace(order.id, {
      ...body,
      newParts: [{ sku, quantity: 1, unitCost: 3, listPrice: 12.5 }],
    }).expect(201);

    const created = await world
      .tp()
      .catalogItem.findFirstOrThrow({ where: { sku } });
    expect(created.retail_price.toFixed(2)).toBe('12.50');
    expect(created.cost_price!.toFixed(2)).toBe('3.00');
    expect(created.unit).toBe('pcs');
  });

  it('bills B for the replaced line: the unbilled receipt carries the new number', async () => {
    const a = await seedArticle(world);
    const b = await seedArticle(world);
    const order = await seedPurchaseOrder(world, [
      { itemId: a.id, quantity: 1 },
    ]);
    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 1)],
      newParts: [{ catalogItemId: b.id, quantity: 1, unitCost: 7 }],
    }).expect(201);
    const bLine = await lineFor(order.id, b.id);
    await receive(order.id, [[bLine.id, 1]]);
    const { vendor_id } = await world
      .tp()
      .purchaseOrder.findFirstOrThrow({ where: { id: order.id } });

    const res = await api()
      .get(`/api/vendors/${vendor_id}/unbilled-receipts`)
      .set(auth())
      .expect(200);

    expect(res.body).toEqual([
      expect.objectContaining({
        purchaseOrderItemId: bLine.id,
        catalogItemId: b.id,
        quantityPending: 1,
        lastUnitCost: 7,
      }),
    ]);
  });

  it('the scanner books B on the line of A only after the replacement is confirmed', async () => {
    const b = await seedArticle(world);
    const a = await seedArticle(world, { supersededById: b.id });
    const order = await seedPurchaseOrder(world, [
      { itemId: a.id, quantity: 1 },
    ]);
    const scan = () =>
      world.call('UpdateAcceptedArticleQuantity', {
        ArticleAcceptingContainerNumber: order.number,
        ArticleNumber: b.sku,
        QuantityDifference: '1',
      });

    const before = await scan();
    expect(before['StatusCode']).not.toBe('0');
    expect(await stockOf(a.id)).toBe(0);

    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 1)],
      newParts: [{ catalogItemId: b.id, quantity: 1 }],
    }).expect(201);
    const after = await scan();

    expect(after['StatusCode']).toBe('0');
    expect(await stockOf(b.id)).toBe(1);
    expect(await stockOf(a.id)).toBe(0);
  });

  it('reversing the receipt brings stock and reservation back', async () => {
    const { b, order, taskId } = await orderForJob();
    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 1)],
      newParts: [{ catalogItemId: b.id, quantity: 1 }],
    }).expect(201);
    const bLine = await lineFor(order.id, b.id);
    await receive(order.id, [[bLine.id, 1]]);
    const [receipt] = (
      await api()
        .get(`/api/purchase-orders/${order.id}/receipts`)
        .set(auth())
        .expect(200)
    ).body;

    await api()
      .post(`/api/purchase-orders/${order.id}/receipts/${receipt.id}/reverse`)
      .set(auth())
      .send({ reason: 'Falsch' })
      .expect(204);

    expect(await stockOf(b.id)).toBe(0);
    const [jobLine] = await jobLines(taskId);
    expect(jobLine.parts_reservations).toEqual([
      expect.objectContaining({
        purchase_order_item_id: bLine.id,
        status: 'ORDERED',
      }),
    ]);
  });

  it('two users confirm at the same moment: one replacement', async () => {
    const a = await seedArticle(world);
    const b = await seedArticle(world);
    const order = await seedPurchaseOrder(world, [
      { itemId: a.id, quantity: 4 },
    ]);
    const body = {
      oldLines: [oldLine(order.itemIds[0], 2)],
      newParts: [{ catalogItemId: b.id, quantity: 2 }],
    };

    const results = await Promise.all([
      replace(order.id, body),
      replace(order.id, body),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(
      await world.tp().purchaseOrderReplacement.count({
        where: { purchase_order_id: order.id },
      }),
    ).toBe(1);
  });

  it('undo puts order, job line and catalog back until the first receipt', async () => {
    const { a, b, order, line, taskId } = await orderForJob(3);
    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 2)],
      newParts: [{ catalogItemId: b.id, quantity: 2 }],
      remember: true,
    }).expect(201);
    const { replacementId } = (await lineFor(order.id, b.id)).replaces[0];

    await api()
      .delete(`/api/purchase-orders/${order.id}/replacements/${replacementId}`)
      .set(auth())
      .expect(204);

    const after = await linesOf(order.id);
    expect(
      after.items.map((i) => [
        i.catalog_item_id,
        Number(i.quantity),
        Number(i.quantity_replaced),
      ]),
    ).toEqual([[a.id, 3, 0]]);
    const lines = await jobLines(taskId);
    expect(lines.map((l) => [l.id, Number(l.quantity)])).toEqual([
      [line.id, 3],
    ]);
    expect(lines[0].parts_reservations.map((r) => Number(r.quantity))).toEqual([
      3,
    ]);
    expect(await successorOf(a.id)).toBeNull();
  });

  it('refuses the undo once the new part arrived', async () => {
    const a = await seedArticle(world);
    const b = await seedArticle(world);
    const order = await seedPurchaseOrder(world, [
      { itemId: a.id, quantity: 1 },
    ]);
    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 1)],
      newParts: [{ catalogItemId: b.id, quantity: 1 }],
    }).expect(201);
    const bLine = await lineFor(order.id, b.id);
    await receive(order.id, [[bLine.id, 1]]);

    const res = await api()
      .delete(
        `/api/purchase-orders/${order.id}/replacements/${bLine.replaces[0].replacementId}`,
      )
      .set(auth())
      .expect(409);

    expect(res.body.code).toBe('PURCHASE_REPLACEMENT_UNDO_BLOCKED');
  });

  it('undoes the replacement after the receipt of the new part was reversed', async () => {
    const { a, b, order, line, taskId } = await orderForJob();
    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 1)],
      newParts: [{ catalogItemId: b.id, quantity: 1 }],
    }).expect(201);
    const bLine = await lineFor(order.id, b.id);
    await receive(order.id, [[bLine.id, 1]]);
    await reverseReceipt(order.id);

    await undo(order.id, bLine.replaces[0].replacementId).expect(204);

    // The new line stays with nothing on it: the reversed receipt names it.
    expect(await quantitiesOf(order.id)).toEqual(
      expect.arrayContaining([
        [a.id, 1, 0],
        [b.id, 0, 0],
      ]),
    );
    const [jobLine] = await jobLines(taskId);
    expect([jobLine.id, jobLine.catalog_item_id]).toEqual([line.id, a.id]);
    expect(jobLine.parts_reservations).toEqual([
      expect.objectContaining({ purchase_order_item_id: order.itemIds[0] }),
    ]);
  });

  it.each([
    ['the first one first', [0, 1]],
    ['the second one first', [1, 0]],
  ])(
    'keeps the quantities right undoing two replacements, %s',
    async (_, undoOrder) => {
      const a = await seedArticle(world);
      const parts = [await seedArticle(world), await seedArticle(world)];
      const units = [6, 4];
      const order = await seedPurchaseOrder(world, [
        { itemId: a.id, quantity: 10 },
      ]);
      const ids: string[] = [];
      for (const [index, part] of parts.entries()) {
        await replace(order.id, {
          oldLines: [oldLine(order.itemIds[0], units[index], index * units[0])],
          newParts: [{ catalogItemId: part.id, quantity: units[index] }],
        }).expect(201);
        ids.push((await lineFor(order.id, part.id)).replaces[0].replacementId);
      }
      const [first, second] = undoOrder;

      await undo(order.id, ids[first]).expect(204);
      expect(await quantitiesOf(order.id)).toEqual(
        expect.arrayContaining([
          [a.id, units[first], units[second]],
          [parts[second].id, units[second], 0],
        ]),
      );
      await undo(order.id, ids[second]).expect(204);
      expect(await quantitiesOf(order.id)).toEqual([[a.id, 10, 0]]);
    },
  );

  it('recalculates the counter total from the lines when undoing', async () => {
    const { b, sales, order } = await orderForCounter();
    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 2)],
      newParts: [{ catalogItemId: b.id, quantity: 2 }],
    }).expect(201);
    const tp = world.tp();
    await tp.salesOrderItem.create({
      data: {
        tenant_id: world.tenant.tenantId,
        sales_order_id: sales.id,
        description: 'Added later',
        quantity: 1,
        unit_price: 15,
        total: 15,
      },
    });

    const { replacementId } = (await lineFor(order.id, b.id)).replaces[0];
    await undo(order.id, replacementId).expect(204);

    const after = await tp.salesOrder.findFirstOrThrow({
      where: { id: sales.id },
    });
    expect(after.total_amount.toFixed(2)).toBe('55.00');
  });

  it('refuses the undo once the new part was picked for the counter line', async () => {
    const { b, salesItem, order } = await orderForCounter();
    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 2)],
      newParts: [{ catalogItemId: b.id, quantity: 2 }],
    }).expect(201);
    const tp = world.tp();
    const location = await tp.storageLocation.findFirstOrThrow({
      where: { site_id: world.siteId },
    });
    await tp.salesOrderItemPick.create({
      data: {
        tenant_id: world.tenant.tenantId,
        site_id: world.siteId,
        sales_order_item_id: salesItem.id,
        catalog_item_id: b.id,
        source_location_id: location.id,
        pick_location_id: location.id,
        quantity: 1,
      },
    });

    const { replacementId } = (await lineFor(order.id, b.id)).replaces[0];
    const res = await undo(order.id, replacementId).expect(409);

    expect(res.body.code).toBe('PURCHASE_REPLACEMENT_UNDO_BLOCKED');
  });

  it('refuses the undo once the new part was staged from stock for the job', async () => {
    const { b, order, taskId } = await orderForJob();
    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 1)],
      newParts: [{ catalogItemId: b.id, quantity: 1 }],
    }).expect(201);
    const [jobLine] = await jobLines(taskId);
    await world.tp().partsReservation.updateMany({
      where: { id: jobLine.parts_reservations[0].id },
      data: { quantity_staged: 1, status: 'STAGED' },
    });

    const { replacementId } = (await lineFor(order.id, b.id)).replaces[0];
    const res = await undo(order.id, replacementId).expect(409);

    expect(res.body.code).toBe('PURCHASE_REPLACEMENT_UNDO_BLOCKED');
  });

  it('refuses to combine a job line and a counter line into one new part', async () => {
    const { a, order, salesItem } = await orderForCounter();
    const c = await seedArticle(world);
    const jobPart = await seedArticle(world);
    const second = await world.tp().purchaseOrderItem.create({
      data: {
        tenant_id: world.tenant.tenantId,
        purchase_order_id: order.id,
        catalog_item_id: jobPart.id,
        line_no: 2,
        quantity: 1,
      },
    });
    await seedReservedLine(world, {
      partId: jobPart.id,
      sku: jobPart.sku,
      orderItemId: second.id,
      quantity: 1,
    });

    const res = await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 2), oldLine(second.id, 1)],
      newParts: [{ catalogItemId: c.id, quantity: 2 }],
    }).expect(409);

    expect(res.body.code).toBe('PURCHASE_REPLACEMENT_SEVERAL_JOBS');
    const untouched = await world
      .tp()
      .salesOrderItem.findFirstOrThrow({ where: { id: salesItem.id } });
    expect(untouched.catalog_item_id).toBe(a.id);
  });

  it('undoes a partial job replacement after its receipt was reversed', async () => {
    const { a, b, order, line, taskId } = await orderForJob(10);
    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 6)],
      newParts: [{ catalogItemId: b.id, quantity: 6 }],
    }).expect(201);
    const bLine = await lineFor(order.id, b.id);
    await receive(order.id, [[bLine.id, 6]]);
    await reverseReceipt(order.id);

    await undo(order.id, bLine.replaces[0].replacementId).expect(204);

    expect(await quantitiesOf(order.id)).toEqual(
      expect.arrayContaining([
        [a.id, 10, 0],
        [b.id, 0, 0],
      ]),
    );
    const lines = await jobLines(taskId);
    const restored = lines.find((l) => l.id === line.id)!;
    expect(Number(restored.quantity)).toBe(10);
    expect(
      restored.parts_reservations.map((r) => [
        r.purchase_order_item_id,
        Number(r.quantity),
      ]),
    ).toEqual([[order.itemIds[0], 10]]);
    // The job line of B stays, cancelled: the stock ledger names its reservation.
    expect(
      lines.filter((l) => l.id !== line.id).map((l) => l.part_execution_status),
    ).toEqual(['CANCELLED']);
  });

  it('undoes after a scanner receipt of the new part was reversed', async () => {
    const { a, b, order } = await orderForJob();
    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 1)],
      newParts: [{ catalogItemId: b.id, quantity: 1 }],
    }).expect(201);
    const bLine = await lineFor(order.id, b.id);
    for (const difference of ['1', '-1']) {
      const result = await world.call('UpdateAcceptedArticleQuantity', {
        ArticleAcceptingContainerNumber: order.number,
        ArticleNumber: b.sku,
        QuantityDifference: difference,
      });
      expect(result['StatusCode']).toBe('0');
    }

    await undo(order.id, bLine.replaces[0].replacementId).expect(204);

    expect(await quantitiesOf(order.id)).toEqual(
      expect.arrayContaining([
        [a.id, 1, 0],
        [b.id, 0, 0],
      ]),
    );
  });

  it('undoes after the rest of the old part arrived for the job', async () => {
    const { a, order, line, b, taskId } = await orderForJob(10);
    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 6)],
      newParts: [{ catalogItemId: b.id, quantity: 6 }],
    }).expect(201);
    const { replacementId } = (await lineFor(order.id, b.id)).replaces[0];
    await receive(order.id, [[order.itemIds[0], 4]]);

    await undo(order.id, replacementId).expect(204);

    expect(await quantitiesOf(order.id)).toEqual([[a.id, 10, 0]]);
    const [jobLine] = await jobLines(taskId);
    expect([jobLine.id, Number(jobLine.quantity)]).toEqual([line.id, 10]);
    expect(
      jobLine.parts_reservations.map((r) => [
        r.status,
        Number(r.quantity),
        Number(r.quantity_received),
      ]),
    ).toEqual([['ORDERED', 10, 4]]);
  });

  it('gives the units back once when two users undo at the same moment', async () => {
    const a = await seedArticle(world);
    const b = await seedArticle(world);
    const order = await seedPurchaseOrder(world, [
      { itemId: a.id, quantity: 10 },
    ]);
    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 6)],
      newParts: [{ catalogItemId: b.id, quantity: 6 }],
    }).expect(201);
    const { replacementId } = (await lineFor(order.id, b.id)).replaces[0];

    const results = await Promise.all([
      undo(order.id, replacementId),
      undo(order.id, replacementId),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([204, 404]);
    expect(await quantitiesOf(order.id)).toEqual([[a.id, 10, 0]]);
  });

  it('keeps a replaced line from being edited or deleted', async () => {
    const a = await seedArticle(world);
    const b = await seedArticle(world);
    const order = await seedPurchaseOrder(
      world,
      [{ itemId: a.id, quantity: 2 }],
      { status: 'DRAFT' },
    );
    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 1)],
      newParts: [{ catalogItemId: b.id, quantity: 1 }],
    }).expect(201);

    const res = await api()
      .delete(`/api/purchase-orders/${order.id}/items/${order.itemIds[0]}`)
      .set(auth())
      .expect(409);

    expect(res.body.code).toBe('PURCHASE_ORDER_ITEM_REPLACED');
  });

  it('changes a counter line to the new part', async () => {
    const { a, b, salesItem, order } = await orderForCounter();
    const tp = world.tp();

    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 2)],
      newParts: [{ catalogItemId: b.id, quantity: 2 }],
    }).expect(201);

    const changed = await tp.salesOrderItem.findFirstOrThrow({
      where: { id: salesItem.id },
    });
    expect(changed.catalog_item_id).toBe(b.id);
    expect(changed.replaces_item_no).toBe(a.sku);
    expect(changed.unit_price.toFixed(2)).toBe('20.00');
    const bLine = await tp.purchaseOrderItem.findFirstOrThrow({
      where: { purchase_order_id: order.id, catalog_item_id: b.id },
    });
    expect(bLine.sales_order_item_id).toBe(salesItem.id);
  });

  it('gives a counter line the core charge of the new part and the old one back on undo (AUT-4908)', async () => {
    const { a, b, sales, salesItem, order } = await orderForCounter();
    const tp = world.tp();
    for (const [part, charge] of [
      [a, 30],
      [b, 50],
    ] as const) {
      await tp.catalogItem.update({
        where: { id: part.id },
        data: { is_exchange_part: true, core_charge_net: charge },
      });
    }
    await tp.salesOrderItem.update({
      where: { id: salesItem.id },
      data: { line_kind: 'PART_EXCHANGE', core_charge_unit_net: 30 },
    });
    await tp.salesOrderItem.create({
      data: {
        tenant_id: world.tenant.tenantId,
        sales_order_id: sales.id,
        line_kind: 'CORE_CHARGE',
        linked_line_id: salesItem.id,
        description: 'Altteilpfand',
        quantity: 2,
        unit_price: 30,
        total: 60,
        position: 1,
      },
    });
    await tp.salesOrder.update({
      where: { id: sales.id },
      data: { total_amount: 100 },
    });
    const coreState = async () => {
      const stored = await tp.salesOrder.findFirstOrThrow({
        where: { id: sales.id },
        include: { items: { where: { linked_line_id: { not: null } } } },
      });
      return {
        total: stored.total_amount.toFixed(2),
        charges: stored.items.map((item) => [
          item.line_kind,
          Number(item.quantity),
          item.unit_price.toFixed(2),
        ]),
      };
    };

    await replace(order.id, {
      oldLines: [oldLine(order.itemIds[0], 2)],
      newParts: [{ catalogItemId: b.id, quantity: 2 }],
    }).expect(201);

    // The agreed 40.00 of the goods stays; the charge is that of B.
    expect(await coreState()).toEqual({
      total: '140.00',
      charges: [['CORE_CHARGE', 2, '50.00']],
    });

    const { replacementId } = (await lineFor(order.id, b.id)).replaces[0];
    await undo(order.id, replacementId).expect(204);

    expect(await coreState()).toEqual({
      total: '100.00',
      charges: [['CORE_CHARGE', 2, '30.00']],
    });
  });

  describe('while the customer order is handed over (AUT-4530)', () => {
    /** The customer order with its lines. */
    const counterState = async (salesOrderId: string) => {
      const tp = world.tp();
      const order = await tp.salesOrder.findFirstOrThrow({
        where: { id: salesOrderId },
        include: { items: { orderBy: { id: 'asc' } } },
      });
      return {
        status: order.status,
        total: order.total_amount.toFixed(2),
        items: order.items.map((item) => [
          item.id,
          item.catalog_item_id,
          Number(item.quantity),
          item.total.toFixed(2),
          item.replaces_item_no,
        ]),
      };
    };

    /** Holds the order row like a handover, sends the request behind it and ends as delivered. */
    const sendDuringHandover = async (
      salesOrderId: string,
      send: () => request.Test,
    ) => {
      const pending: Array<Promise<request.Response>> = [];
      await prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM sales_orders WHERE id = ${salesOrderId} FOR UPDATE`;
          pending.push(send().then((res) => res));
          await waitForBlockedLock(prisma);
          await tx.$executeRaw`UPDATE sales_orders SET status = 'DELIVERED' WHERE id = ${salesOrderId}`;
        },
        { timeout: 20_000 },
      );
      return pending[0];
    };

    it('orders the new part but leaves the delivered order as it is', async () => {
      const { b, sales, order } = await orderForCounter();
      const before = await counterState(sales.id);

      const res = await sendDuringHandover(sales.id, () =>
        replace(order.id, {
          oldLines: [oldLine(order.itemIds[0], 2)],
          newParts: [{ catalogItemId: b.id, quantity: 2 }],
        }),
      );

      expect(res.status).toBe(201);
      expect(await counterState(sales.id)).toEqual({
        ...before,
        status: 'DELIVERED',
      });
      const bLine = await world.tp().purchaseOrderItem.findFirstOrThrow({
        where: { purchase_order_id: order.id, catalog_item_id: b.id },
      });
      expect(Number(bLine.quantity)).toBe(2);
      expect(bLine.sales_order_item_id).toBeNull();
    });

    it('refuses the undo that waited for the handover', async () => {
      const { b, sales, order } = await orderForCounter();
      await replace(order.id, {
        oldLines: [oldLine(order.itemIds[0], 2)],
        newParts: [{ catalogItemId: b.id, quantity: 2 }],
      }).expect(201);
      const { replacementId } = (await lineFor(order.id, b.id)).replaces[0];
      const before = await counterState(sales.id);

      const res = await sendDuringHandover(sales.id, () =>
        undo(order.id, replacementId),
      );

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('PURCHASE_REPLACEMENT_UNDO_BLOCKED');
      expect(await counterState(sales.id)).toEqual({
        ...before,
        status: 'DELIVERED',
      });
    });

    it('refuses the undo after a handover, also for the line the replacement created', async () => {
      const { a, b, sales, order } = await orderForCounter();
      const tp = world.tp();
      await prisma.tenant.update({
        where: { id: world.tenant.tenantId },
        data: { counter_collective_billing_enabled: true },
        select: { id: true },
      });
      await tp.customer.update({
        where: { id: sales.customer_id },
        data: { counter_collective_billing: true },
        select: { id: true },
      });
      // Only one of two units is replaced, so B gets its own line on the order.
      await replace(order.id, {
        oldLines: [oldLine(order.itemIds[0], 1)],
        newParts: [{ catalogItemId: b.id, quantity: 1 }],
      }).expect(201);
      const { replacementId } = (await lineFor(order.id, b.id)).replaces[0];
      // Both parts come from the shelf; the supplier has delivered nothing.
      await runInTestSession(world.tenant, world.siteId, () =>
        app.get(LedgerService).recordTransactions(
          [a.id, b.id].map((itemId) => ({
            itemId,
            locationId: world.bins['R-12'],
            quantity: 1,
            type: 'PURCHASE_RECEIPT' as const,
            referenceId: `AUT4530-${randomUUID()}`,
            costBasis: 5,
          })),
        ),
      );
      await api()
        .post(`/api/sales-orders/${sales.id}/hand-over`)
        .set({ ...auth(), 'Idempotency-Key': randomUUID() })
        .send({})
        .expect(201);
      const before = await counterState(sales.id);
      expect(before.items).toHaveLength(2);

      const res = await undo(order.id, replacementId).expect(409);

      expect(res.body.code).toBe('PURCHASE_REPLACEMENT_UNDO_BLOCKED');
      expect(await counterState(sales.id)).toEqual(before);
      const delivered = await tp.salesDeliveryLine.findMany({
        where: { delivery: { sales_order_id: sales.id } },
      });
      expect(delivered.map((line) => line.catalog_item_id).sort()).toEqual(
        [a.id, b.id].sort(),
      );
      expect([await stockOf(a.id), await stockOf(b.id)]).toEqual([0, 0]);
    });
  });

  it('answers 403 for a role without the receiving permission', async () => {
    const a = await seedArticle(world);
    const b = await seedArticle(world);
    const order = await seedPurchaseOrder(world, [
      { itemId: a.id, quantity: 1 },
    ]);
    const techBearer = await createMemberBearer(
      prisma,
      app.get(AuthService),
      world.tenant,
      'TECH',
    );

    await api()
      .post(`/api/purchase-orders/${order.id}/replacements`)
      .set({ Authorization: techBearer })
      .send({
        source: 'MANUAL',
        oldLines: [oldLine(order.itemIds[0], 1)],
        newParts: [{ catalogItemId: b.id, quantity: 1 }],
      })
      .expect(403);
  });
});
