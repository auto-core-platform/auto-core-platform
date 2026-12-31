import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createRoleBearer } from './helpers/role-session.js';
import {
  createWorkshopInvoicingSuite,
  createWorkshopOrderWithTask,
  type WorkshopInvoicingSuite,
} from './helpers/workshop-invoicing-suite.js';
import { teardownTestApp } from './test-lifecycle.js';
import { resolveTestMainSiteId } from './tenant-test-utils.js';

const STOCK = 8;

describe('Lowering an issued part returns the difference (AUT-4827) (e2e)', () => {
  let suite: WorkshopInvoicingSuite;
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let siteId: string;
  let binId: string;
  let toteId: string;
  let sequence = 0;

  beforeAll(async () => {
    suite = await createWorkshopInvoicingSuite();
    ({ app, prisma, tenantId } = suite);
    siteId = await resolveTestMainSiteId(suite.basePrisma, tenantId);
    const location = async (code: string, type: 'bin' | 'staging_tote') =>
      (
        await prisma.storageLocation.create({
          data: {
            tenant_id: tenantId,
            site_id: siteId,
            code,
            name: code,
            type,
          },
        })
      ).id;
    binId = await location('RIP-BIN', 'bin');
    toteId = await location('RIP-TOTE', 'staging_tote');
  });

  // No tenant cleanup: issued stock leaves immutable ledger rows that point at the reservations.
  afterAll(async () => {
    await teardownTestApp(app, suite.basePrisma);
  });

  // Each scenario starts with a free tote.
  beforeEach(async () => {
    await prisma.workshopOrder.updateMany({
      where: { tenant_id: tenantId },
      data: { staging_location_id: null },
    });
  });

  const call = (
    method: 'get' | 'post' | 'patch',
    path: string,
    body?: object,
    token = suite.authToken,
  ) =>
    request(app.getHttpServer())
      [method](`/api/${path}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  /** A line of 6 pieces with `issued` of them issued at 10.00; 8 pieces were in the bin. */
  async function issuedOrder(issued = 6) {
    const { orderId, taskId } = await createWorkshopOrderWithTask(
      suite,
      'Ignition',
    );
    const item = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `RIP-SKU-${Date.now()}-${(sequence += 1)}`,
        name: 'Spark plug',
        cost_price: 10,
        retail_price: 20,
      },
    });
    const line = await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: taskId,
        type: 'PART',
        part_execution_status: 'PENDING_PICK',
        item_no: item.sku,
        description: item.name,
        quantity: 6,
        unit_price: 20,
        catalog_item_id: item.id,
      },
    });
    await prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        catalog_item_id: item.id,
        site_id: siteId,
        location_id: binId,
        quantity_on_hand: STOCK,
      },
    });
    await prisma.inventoryValuation.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: suite.legalEntityId,
        catalog_item_id: item.id,
        average_unit_cost: 10,
        valued_quantity: STOCK,
      },
    });
    const order = {
      orderId,
      taskId,
      lineId: line.id,
      itemId: item.id,
      linePath: `workshop/orders/${orderId}/tasks/${taskId}/line-items/${line.id}`,
    };
    const reservation = await call('post', 'parts-reservations', {
      workshopTaskLineItemId: line.id,
      quantity: 6,
      locationId: binId,
    }).expect(201);
    await call('post', `workshop/orders/${orderId}/pick-parts`, {
      destinationLocationId: toteId,
      items: [{ workshopTaskLineItemId: line.id, quantity: issued }],
    }).expect(201);
    await call('post', `${order.linePath}/issue`, {}).expect(200);
    return { ...order, reservationId: reservation.body.id as string };
  }

  type Order = Awaited<ReturnType<typeof issuedOrder>>;

  const finish = (order: Order) =>
    call('patch', `workshop/orders/${order.orderId}/tasks/${order.taskId}`, {
      status: 'DONE',
    }).expect(200);

  const reduce = (
    order: Order,
    issuedQuantity: number,
    quantity: number,
    token?: string,
  ) =>
    call(
      'post',
      `${order.linePath}/reduce-issued`,
      { quantity, issuedQuantity, returnLocationId: binId },
      token,
    );

  const ledgerOf = (order: Order) =>
    prisma.inventoryTransaction.findMany({
      where: { tenant_id: tenantId, item_id: order.itemId },
      orderBy: { seq: 'asc' },
    });

  /** Quantity, cost and whether the booking closes the issue row. */
  const consumptionOf = async (order: Order) =>
    (await ledgerOf(order))
      .filter((row) => row.type === 'WORKSHOP_CONSUMPTION')
      .map((row) => [
        row.quantity.toNumber(),
        row.cost_basis?.toNumber(),
        row.reversal_of_transaction_id !== null,
      ]);

  async function state(order: Order) {
    const stored = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: order.orderId, tenant_id: tenantId },
    });
    const line = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { id: order.lineId, tenant_id: tenantId },
    });
    const stock = await prisma.inventoryStock.findFirstOrThrow({
      where: {
        tenant_id: tenantId,
        catalog_item_id: order.itemId,
        location_id: binId,
      },
    });
    const slices = await prisma.partsReservation.aggregate({
      where: { tenant_id: tenantId, workshop_task_line_item_id: order.lineId },
      _sum: { quantity_consumed: true, quantity_staged: true },
    });
    return {
      status: stored.status,
      line: line.part_execution_status,
      quantity: line.quantity.toNumber(),
      bin: stock.quantity_on_hand.toNumber(),
      reserved: stock.quantity_reserved.toNumber(),
      consumed: slices._sum.quantity_consumed?.toNumber(),
      staged: slices._sum.quantity_staged?.toNumber(),
      ledgerRows: (await ledgerOf(order)).length,
    };
  }

  it('WHEN 6 issued become 4 on a finished order THEN 2 are back at the issue cost and the order stays finished', async () => {
    const order = await issuedOrder();
    await finish(order);
    expect(await state(order)).toMatchObject({
      status: 'COMPLETED',
      bin: 2,
      consumed: 6,
    });
    await prisma.inventoryValuation.updateMany({
      where: { tenant_id: tenantId, catalog_item_id: order.itemId },
      data: { average_unit_cost: 12 },
    });
    const before = new Set((await ledgerOf(order)).map((row) => row.id));

    const { body } = await reduce(order, 6, 4).expect(200);

    expect(body).toEqual({ id: order.lineId, quantity: 4, returned: 2 });
    expect(await state(order)).toMatchObject({
      status: 'COMPLETED',
      line: 'CONSUMED',
      quantity: 4,
      bin: 4,
      reserved: 0,
      consumed: 4,
      staged: 0,
    });
    expect(await consumptionOf(order)).toEqual([
      [-6, 10, false],
      [2, 10, false],
    ]);
    const { order_number: number } =
      await prisma.workshopOrder.findFirstOrThrow({
        where: { id: order.orderId, tenant_id: tenantId },
      });
    const history = await call(
      'get',
      `inventory/${order.itemId}/history`,
    ).expect(200);
    const booked = (
      history.body.data as { id: string; reference: object }[]
    ).filter((row) => !before.has(row.id));
    // The return at the old tote and the move from there into the bin.
    expect(booked).toHaveLength(3);
    for (const row of booked) {
      expect(row.reference).toMatchObject({ kind: 'WORK_ORDER', number });
    }
  });

  it('WHEN the invoice is issued THEN lowering is refused with the credit note code and nothing changes', async () => {
    const order = await issuedOrder();
    await finish(order);
    const draft = await call(
      'post',
      `workshop/orders/${order.orderId}/create-invoice`,
    ).expect(201);
    await call('patch', `invoices/${draft.body.id}/issue`).expect(200);
    const before = await state(order);

    const refused = await reduce(order, 6, 4).expect(409);

    expect(refused.body.code).toBe('WORKSHOP_LINE_BILLED_CREDIT_NOTE_REQUIRED');
    expect(await state(order)).toEqual(before);
  });

  it('WHEN two people lower the line at the same time THEN one return is booked and the other is told', async () => {
    const order = await issuedOrder();
    await finish(order);

    const answers = await Promise.all([
      reduce(order, 6, 4),
      reduce(order, 6, 4),
    ]);

    expect(
      answers
        .map(({ status, body }) => [status, body.code ?? null])
        .sort(([a], [b]) => a - b),
    ).toEqual([
      [200, null],
      [409, 'WORKSHOP_PART_ISSUE_CHANGED'],
    ]);
    expect(await state(order)).toMatchObject({
      quantity: 4,
      bin: 4,
      consumed: 4,
    });
  });

  it('WHEN 2 and then 1 came back and the order is cancelled THEN only the rest of 3 returns', async () => {
    const order = await issuedOrder();
    await reduce(order, 6, 4).expect(200);
    await reduce(order, 4, 3).expect(200);
    const preview = await call(
      'get',
      `workshop/orders/${order.orderId}/cancel-preview`,
    ).expect(200);
    const issued = preview.body.issuedParts as {
      reservationId: string;
      quantity: number;
      issueSource: string;
    }[];
    expect(issued).toEqual([
      expect.objectContaining({ quantity: 3, issueSource: 'LEDGER' }),
    ]);

    await call('post', `workshop/orders/${order.orderId}/cancel`, {
      reason: 'CUSTOMER_CANCELLED',
      issuedReturns: issued.map(({ reservationId, quantity }) => ({
        reservationId,
        quantity,
        locationId: binId,
      })),
    }).expect(200);

    expect(await consumptionOf(order)).toEqual([
      [-6, 10, false],
      [2, 10, false],
      [1, 10, false],
      [3, 10, true],
    ]);
    expect(await state(order)).toMatchObject({
      status: 'CANCELLED',
      bin: STOCK,
      reserved: 0,
      consumed: 0,
    });
  });

  it('WHEN 2 and then 1 came back and the issue is undone THEN only the rest of 3 is staged again', async () => {
    const order = await issuedOrder();
    await reduce(order, 6, 4).expect(200);
    await reduce(order, 4, 3).expect(200);

    await call('post', `${order.linePath}/undo-issue`, {}).expect(200);

    expect(await consumptionOf(order)).toEqual([
      [-6, 10, false],
      [2, 10, false],
      [1, 10, false],
      [3, 10, true],
    ]);
    expect(await state(order)).toMatchObject({
      line: 'STAGED',
      quantity: 3,
      bin: 5,
      consumed: 0,
      staged: 3,
    });
  });

  it('WHEN the open rest of a partly issued reservation was released THEN the order shows 4 issued and 1 can return', async () => {
    const order = await issuedOrder(4);
    await call(
      'post',
      `parts-reservations/${order.reservationId}/release`,
      {},
    ).expect(201);
    expect(
      await prisma.partsReservation.findFirstOrThrow({
        where: { id: order.reservationId, tenant_id: tenantId },
      }),
    ).toMatchObject({ status: 'CANCELLED' });
    const shown = await call('get', `workshop/orders/${order.orderId}`).expect(
      200,
    );
    expect(shown.body.tasks[0].lineItems[0]).toMatchObject({
      qty: 4,
      consumedQty: 4,
    });

    const { body } = await reduce(order, 4, 3).expect(200);

    expect(body).toMatchObject({ quantity: 3, returned: 1 });
    expect(await state(order)).toMatchObject({
      line: 'CONSUMED',
      quantity: 3,
      bin: 5,
      reserved: 0,
      consumed: 3,
    });
  });

  it('WHEN a mechanic lowers the line THEN it is refused with 403', async () => {
    const order = await issuedOrder();
    const before = await state(order);
    const techToken = await createRoleBearer(
      app,
      suite.basePrisma,
      { tenantId, firebaseUid: '', email: '', role: 'TECH' },
      siteId,
      'TECH',
    );

    await reduce(order, 6, 4, techToken).expect(403);

    expect(await state(order)).toEqual(before);
  });
});
