import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createWorkshopInvoicingSuite,
  createWorkshopVehicle,
} from './helpers/workshop-invoicing-suite.js';
import { teardownTestApp } from './test-lifecycle.js';
import { resolveTestMainSiteId } from './tenant-test-utils.js';

const STOCK = 8;

type IssuedPart = {
  reservationId: string;
  quantity: number;
  issueSource: string;
};

describe('Cancelling an order returns its issued parts (AUT-4826) (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let authToken: string;
  let customerId: string;
  let tenantId: string;
  let siteId: string;
  let legalEntityId: string;
  let binId: string;
  let toteA: string;
  let toteB: string;
  let sequence = 0;

  beforeAll(async () => {
    ({
      app,
      basePrisma,
      prisma,
      tenantId,
      authToken,
      customerId,
      legalEntityId,
    } = await createWorkshopInvoicingSuite());
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);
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
    binId = await location('CIP-BIN', 'bin');
    toteA = await location('CIP-TOTE-A', 'staging_tote');
    toteB = await location('CIP-TOTE-B', 'staging_tote');
  });

  // No tenant cleanup: issued stock leaves immutable ledger rows that point at the reservations.
  afterAll(async () => {
    await teardownTestApp(app, basePrisma);
  });

  // Each scenario starts with both totes free.
  beforeEach(async () => {
    await prisma.workshopOrder.updateMany({
      where: { tenant_id: tenantId },
      data: { staging_location_id: null },
    });
  });

  const call = (method: 'get' | 'post', path: string, body?: object) =>
    request(app.getHttpServer())
      [method](`/api/${path}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send(body);

  /** An order with one part line; 8 pieces of the part at 10.00 are in the bin. */
  async function createOrder(quantity: number) {
    const stamp = `${Date.now()}-${(sequence += 1)}`;
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        order_number: `CIP-${stamp}`,
        status: 'INTAKE',
        customer_id: customerId,
        vehicle_id: await createWorkshopVehicle(prisma, customerId),
      },
    });
    const task = await prisma.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: order.id,
        title: 'Ignition',
      },
    });
    const item = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `CIP-SKU-${stamp}`,
        name: 'Spark plug',
        cost_price: 10,
        retail_price: 20,
      },
    });
    const line = await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: task.id,
        type: 'PART',
        part_execution_status: 'PENDING_PICK',
        item_no: item.sku,
        description: item.name,
        quantity,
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
        legal_entity_id: legalEntityId,
        catalog_item_id: item.id,
        average_unit_cost: 10,
        valued_quantity: STOCK,
      },
    });
    return {
      orderId: order.id,
      orderNumber: order.order_number,
      taskId: task.id,
      lineId: line.id,
      itemId: item.id,
    };
  }

  type Order = Awaited<ReturnType<typeof createOrder>>;

  const reserve = (order: Order, quantity: number) =>
    call('post', 'parts-reservations', {
      workshopTaskLineItemId: order.lineId,
      quantity,
      locationId: binId,
    }).expect(201);

  const pick = (order: Order, quantity: number, toteId = toteA) =>
    call('post', `workshop/orders/${order.orderId}/pick-parts`, {
      destinationLocationId: toteId,
      items: [{ workshopTaskLineItemId: order.lineId, quantity }],
    }).expect(201);

  const lineAction = (order: Order, action: 'issue' | 'undo-issue') =>
    call(
      'post',
      `workshop/orders/${order.orderId}/tasks/${order.taskId}/line-items/${order.lineId}/${action}`,
      {},
    );

  async function pickAndIssue(order: Order, quantity: number) {
    await pick(order, quantity);
    await lineAction(order, 'issue').expect(200);
  }

  const preview = async (order: Order) =>
    (
      await call(
        'get',
        `workshop/orders/${order.orderId}/cancel-preview`,
      ).expect(200)
    ).body as {
      stagedParts: { reservationId: string; quantity: number }[];
      issuedParts: IssuedPart[];
    };

  /** What the dialog sends when every issued part goes back to `locationId`. */
  const returnsTo = async (order: Order, locationId = binId) =>
    (await preview(order)).issuedParts.map(({ reservationId, quantity }) => ({
      reservationId,
      quantity,
      locationId,
    }));

  const cancel = (order: Order, body: object = {}) =>
    call('post', `workshop/orders/${order.orderId}/cancel`, {
      reason: 'CUSTOMER_CANCELLED',
      ...body,
    });

  const stockIn = async (order: Order, locationId: string) =>
    (
      await prisma.inventoryStock.findFirst({
        where: {
          tenant_id: tenantId,
          catalog_item_id: order.itemId,
          location_id: locationId,
        },
      })
    )?.quantity_on_hand.toNumber() ?? 0;

  const ledgerOf = (order: Order) =>
    prisma.inventoryTransaction.findMany({
      where: { tenant_id: tenantId, item_id: order.itemId },
      orderBy: { seq: 'asc' },
    });

  /** Each issue booking with the quantity and cost of its reversals. */
  async function issuesOf(order: Order) {
    const rows = await ledgerOf(order);
    return rows
      .filter(
        (row) => row.type === 'WORKSHOP_CONSUMPTION' && row.quantity.lt(0),
      )
      .map((issue) => ({
        quantity: issue.quantity.toNumber(),
        cost: issue.cost_basis?.toNumber(),
        reversals: rows
          .filter((row) => row.reversal_of_transaction_id === issue.id)
          .map((row) => [row.quantity.toNumber(), row.cost_basis?.toNumber()]),
      }));
  }

  /** Everything a refused cancellation must leave alone. */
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
      lineQuantity: line.quantity.toNumber(),
      bin: stock.quantity_on_hand.toNumber(),
      reserved: stock.quantity_reserved.toNumber(),
      consumed: slices._sum.quantity_consumed?.toNumber(),
      staged: slices._sum.quantity_staged?.toNumber(),
      ledgerRows: (await ledgerOf(order)).length,
    };
  }

  it('WHEN 2 parts were issued in two steps THEN both return at their issue cost, although no tote is free', async () => {
    const order = await createOrder(2);
    await reserve(order, 2);
    await pickAndIssue(order, 1);
    // The average moves between the two issues, so each has its own cost.
    await prisma.inventoryValuation.updateMany({
      where: { tenant_id: tenantId, catalog_item_id: order.itemId },
      data: { average_unit_cost: 12 },
    });
    await pickAndIssue(order, 1);
    await pick(await createOrder(1), 1, toteA);
    await pick(await createOrder(1), 1, toteB);
    expect(await stockIn(order, binId)).toBe(6);
    expect((await preview(order)).issuedParts).toEqual([
      expect.objectContaining({ quantity: 2, issueSource: 'LEDGER' }),
    ]);
    const before = new Set((await ledgerOf(order)).map((row) => row.id));

    await cancel(order, { issuedReturns: await returnsTo(order) }).expect(200);

    expect(await state(order)).toMatchObject({
      status: 'CANCELLED',
      line: 'CANCELLED',
      bin: STOCK,
      reserved: 0,
      consumed: 0,
      staged: 0,
    });
    expect(await stockIn(order, toteA)).toBe(0);
    expect(await issuesOf(order)).toEqual([
      { quantity: -1, cost: 10, reversals: [[1, 10]] },
      { quantity: -1, cost: 12, reversals: [[1, 12]] },
    ]);
    const history = await call(
      'get',
      `inventory/${order.itemId}/history`,
    ).expect(200);
    const booked = (
      history.body.data as { id: string; reference: object }[]
    ).filter((row) => !before.has(row.id));
    // Per issue: the reversal at the old tote and the move from there into the bin.
    expect(booked).toHaveLength(6);
    for (const row of booked) {
      expect(row.reference).toMatchObject({
        kind: 'WORK_ORDER',
        number: order.orderNumber,
      });
    }
  });

  it('WHEN a line is issued, staged and reserved at once THEN each quantity is handled once', async () => {
    const order = await createOrder(4);
    await reserve(order, 4);
    await pickAndIssue(order, 2);
    await pick(order, 1);
    expect(await state(order)).toMatchObject({
      bin: 5,
      reserved: 1,
      consumed: 2,
      staged: 1,
    });
    const { stagedParts, issuedParts } = await preview(order);
    expect(stagedParts.map((part) => part.quantity)).toEqual([1]);
    expect(issuedParts.map((part) => part.quantity)).toEqual([2]);
    expect(stagedParts[0].reservationId).toBe(issuedParts[0].reservationId);

    await cancel(order, {
      issuedReturns: await returnsTo(order),
      returnLocations: [
        { reservationId: stagedParts[0].reservationId, locationId: binId },
      ],
    }).expect(200);

    expect(await state(order)).toMatchObject({
      status: 'CANCELLED',
      bin: STOCK,
      reserved: 0,
      consumed: 0,
      staged: 0,
    });
    expect(await stockIn(order, toteA)).toBe(0);
    expect(await issuesOf(order)).toEqual([
      { quantity: -2, cost: 10, reversals: [[2, 10]] },
    ]);
  });

  it('WHEN 1 of 3 was issued THEN exactly 1 comes back', async () => {
    const order = await createOrder(3);
    await pickAndIssue(order, 1);
    expect(await stockIn(order, binId)).toBe(7);

    await cancel(order, { issuedReturns: await returnsTo(order) }).expect(200);

    expect(await state(order)).toMatchObject({ bin: STOCK, consumed: 0 });
    expect(await issuesOf(order)).toEqual([
      { quantity: -1, cost: 10, reversals: [[1, 10]] },
    ]);
  });

  it.each<{
    name: string;
    body: (part: IssuedPart) => object;
    status: number;
    code: string;
  }>([
    {
      name: 'does not name the issued part',
      body: () => ({}),
      status: 409,
      code: 'WORKSHOP_ORDER_ISSUED_PARTS_NOT_RETURNED',
    },
    {
      name: 'names another quantity',
      body: ({ reservationId }) => ({
        issuedReturns: [{ reservationId, quantity: 1, locationId: binId }],
      }),
      status: 409,
      code: 'WORKSHOP_ORDER_ISSUED_PARTS_NOT_RETURNED',
    },
    {
      name: 'names only bins for staged parts',
      body: ({ reservationId }) => ({
        returnLocationId: binId,
        returnLocations: [{ reservationId, locationId: binId }],
      }),
      status: 409,
      code: 'WORKSHOP_ORDER_ISSUED_PARTS_NOT_RETURNED',
    },
    {
      name: 'lets a part issued in ACP stay issued',
      body: ({ reservationId, quantity }) => ({
        issuedReturns: [{ reservationId, quantity, staysIssued: true }],
      }),
      status: 409,
      code: 'WORKSHOP_ORDER_ISSUED_PARTS_NOT_RETURNED',
    },
    {
      name: 'returns the part into a tote',
      body: ({ reservationId, quantity }) => ({
        issuedReturns: [{ reservationId, quantity, locationId: toteB }],
      }),
      status: 422,
      code: 'PARTS_RETURN_LOCATION_UNAVAILABLE',
    },
  ])(
    'WHEN the request $name THEN it is refused and nothing changes',
    async ({ body, status, code }) => {
      const order = await createOrder(2);
      await pickAndIssue(order, 2);
      const [part] = (await preview(order)).issuedParts;
      const before = await state(order);
      expect(before).toMatchObject({ status: 'INTAKE', bin: 6, consumed: 2 });

      const refused = await cancel(order, body(part)).expect(status);

      expect(refused.body.code).toBe(code);
      expect(await state(order)).toEqual(before);
    },
  );

  it('WHEN the cancellation is undone THEN nothing is booked, and a second cancel returns only the new issue', async () => {
    const order = await createOrder(2);
    await pickAndIssue(order, 2);
    await cancel(order, { issuedReturns: await returnsTo(order) }).expect(200);
    const cancelled = await state(order);

    const reopened = await call(
      'post',
      `workshop/orders/${order.orderId}/reopen-cancelled`,
    ).expect(200);

    expect(reopened.body.conflicts.parts).toEqual([]);
    expect(await state(order)).toEqual({
      ...cancelled,
      status: 'INTAKE',
      line: 'PENDING_PICK',
      lineQuantity: 2,
      reserved: 2,
    });

    await pickAndIssue(order, 2);
    expect(await stockIn(order, binId)).toBe(6);
    await cancel(order, { issuedReturns: await returnsTo(order) }).expect(200);

    expect(await state(order)).toMatchObject({
      status: 'CANCELLED',
      bin: STOCK,
      reserved: 0,
      consumed: 0,
    });
    expect(await issuesOf(order)).toEqual([
      { quantity: -2, cost: 10, reversals: [[2, 10]] },
      { quantity: -2, cost: 10, reversals: [[2, 10]] },
    ]);
  });

  it('WHEN cancel and undo of the issue run at the same time THEN exactly one of them books the return', async () => {
    const order = await createOrder(2);
    await pickAndIssue(order, 2);
    const issuedReturns = await returnsTo(order);

    const [cancelled, undone] = await Promise.all([
      cancel(order, { issuedReturns }),
      lineAction(order, 'undo-issue'),
    ]);

    expect(await issuesOf(order)).toEqual([
      { quantity: -2, cost: 10, reversals: [[2, 10]] },
    ]);
    const bins = {
      bin: await stockIn(order, binId),
      tote: await stockIn(order, toteA),
    };
    const { status } = await state(order);
    if (cancelled.status === 200) {
      expect([
        [409, 'WORKSHOP_PART_NOT_ISSUED'],
        [400, 'WORKSHOP_ORDER_CANCELLED'],
      ]).toContainEqual([undone.status, undone.body.code]);
      expect({ status, ...bins }).toEqual({
        status: 'CANCELLED',
        bin: STOCK,
        tote: 0,
      });
    } else {
      expect([cancelled.status, cancelled.body.code, undone.status]).toEqual([
        409,
        'WORKSHOP_ORDER_ISSUED_PARTS_NOT_RETURNED',
        200,
      ]);
      expect({ status, ...bins }).toEqual({
        status: 'INTAKE',
        bin: 6,
        tote: 2,
      });
    }
  });

  it('WHEN a cancelled order is cancelled again THEN it is refused and nothing is booked', async () => {
    const order = await createOrder(2);
    await pickAndIssue(order, 2);
    const issuedReturns = await returnsTo(order);
    await cancel(order, { issuedReturns }).expect(200);
    const before = await state(order);

    const refused = await cancel(order, { issuedReturns }).expect(409);

    expect(refused.body.code).toBe('WORKSHOP_ORDER_NOT_CANCELLABLE');
    expect(await state(order)).toEqual(before);
  });
});
