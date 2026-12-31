import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { TenantMemberRole } from '@prisma/client';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupPartsVendorTenant } from './helpers/parts-vendor-setup.js';
import { waitForBlockedLock } from './helpers/pg-lock-wait.js';
import { sendWhileReceiptHoldsReservation } from './helpers/purchase-lock-order.js';
import { sendWhileWorkHoldsTask } from './helpers/workshop-lock-order.js';
import { createRoleBearer, teardownTestSuite } from './helpers/role-session.js';
import {
  createTenantAwarePrisma,
  type TestTenantResult,
} from './tenant-test-utils.js';

jest.setTimeout(60000);

describe('Parts on order that are no longer needed (AUT-4593, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let token: string;
  let siteId: string;
  let vendorId: string;
  let vehicleId: string;
  let sequence = 0;

  const db = () => createTenantAwarePrisma(prisma, tenant.tenantId);
  const call = (
    method: 'get' | 'post' | 'delete',
    path: string,
    bearer: string = token,
  ) =>
    request(app.getHttpServer())
      [method](`/api${path}`)
      .set('Authorization', `Bearer ${bearer}`);

  beforeAll(async () => {
    ({ app, prisma, tenant, token, siteId, vendorId } =
      await setupPartsVendorTenant({
        slug: 'aut4593',
        warehouseCode: 'WH-4593',
        binCode: 'BIN-4593',
        vendorName: 'Clutch vendor',
        accountNumber: 'AUT4593',
      }));
    vehicleId = (
      await db().vehicle.create({
        data: {
          tenant_id: tenant.tenantId,
          make: 'VW',
          model: 'Golf',
          year: 2020,
        },
      })
    ).id;
  });

  afterAll(async () => {
    await teardownTestSuite(app, prisma, tenant);
  });

  const part = () => {
    sequence += 1;
    return db().catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `KIT-${sequence}`,
        name: 'Clutch kit',
        cost_price: 10,
        retail_price: 20,
      },
    });
  };

  /** A scheduled job with one part line. */
  const job = async (catalogItemId: string, quantity: number) => {
    sequence += 1;
    const order = await db().workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        order_number: `WO-4593-${sequence}`,
        site_id: siteId,
        vehicle_id: vehicleId,
        status: 'SCHEDULED',
      },
    });
    const task = await db().workshopTask.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_order_id: order.id,
        title: 'Clutch',
      },
    });
    const line = await db().workshopTaskLineItem.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_task_id: task.id,
        type: 'PART',
        part_execution_status: 'PENDING_PICK',
        item_no: 'KIT',
        description: 'Clutch kit',
        quantity,
        unit_price: 20,
        catalog_item_id: catalogItemId,
      },
    });
    return { orderId: order.id, lineId: line.id };
  };

  /** A job whose part is on a purchase order, sent unless `send` is false. */
  const orderedJob = async (quantity = 1, send = true) => {
    const item = await part();
    const created = await job(item.id, quantity);
    const po = await call('post', '/parts-requisitions/order')
      .send({
        vendorId,
        items: [
          { workshopTaskLineItemId: created.lineId, quantity, unitCost: 10 },
        ],
      })
      .expect(201);
    const poId = po.body.id as string;
    if (send) {
      await call('post', `/purchase-orders/${poId}/mark-as-sent`).expect(200);
    }
    return {
      ...created,
      catalogItemId: item.id,
      poId,
      itemId: po.body.items[0].id as string,
    };
  };

  const cancelJob = (orderId: string) =>
    call('post', `/workshop/orders/${orderId}/cancel`)
      .send({ reason: 'DUPLICATE' })
      .expect(200);
  const list = async (query = '') =>
    (await call('get', `/part-cancellations${query}`).expect(200)).body as {
      purchaseOrderItemId: string;
      state: string;
      quantity: string;
      costAmount: string | null;
      reason: string | null;
    }[];
  const entry = async (itemId: string, query = '') =>
    (await list(query)).find((row) => row.purchaseOrderItemId === itemId);
  const requestByPhone = (itemId: string) =>
    call('post', `/part-cancellations/${itemId}/request`).send({
      channel: 'PHONE',
      contactName: 'Frau Huber',
    });
  const answer = (itemId: string, value: 'CONFIRMED' | 'REFUSED') =>
    call('post', `/part-cancellations/${itemId}/answer`).send({
      answer: value,
      costAmount: 12.5,
      costNote: 'Restocking fee',
    });
  const onOrderQuantity = async (catalogItemId: string) =>
    (
      await db().purchaseOrderItem.findMany({
        where: {
          catalog_item_id: catalogItemId,
          purchase_order: { status: { in: ['SENT', 'PARTIAL'] } },
        },
      })
    ).reduce(
      (sum, row) => sum + Number(row.quantity) - Number(row.quantity_received),
      0,
    );

  it('WHEN a workshop order with 1 ordered part is cancelled THEN the parts department has an entry with the advisor wish', async () => {
    const ordered = await orderedJob();
    const onOrder = await call(
      'get',
      `/part-cancellations/on-order?workshopOrderId=${ordered.orderId}`,
    ).expect(200);
    expect(onOrder.body).toEqual([
      expect.objectContaining({
        purchaseOrderItemId: ordered.itemId,
        vendorName: 'Clutch vendor',
        state: 'ORDERED',
        quantity: '1',
      }),
    ]);
    expect(await entry(ordered.itemId)).toBeUndefined();

    await call('post', '/part-cancellations/wish')
      .send({ purchaseOrderItemIds: [ordered.itemId], wish: 'CANCEL' })
      .expect(204);
    await cancelJob(ordered.orderId);

    expect(await entry(ordered.itemId)).toMatchObject({
      state: 'OPEN',
      wish: 'CANCEL',
      abandoned: true,
      quantity: '1',
      origin: { type: 'WORKSHOP', id: ordered.orderId },
    });
  });

  it('WHEN the goods arrive while the cancellation is only requested THEN the receipt works and the request ends with a hint', async () => {
    const ordered = await orderedJob();
    await cancelJob(ordered.orderId);
    await requestByPhone(ordered.itemId).expect(204);
    expect(await entry(ordered.itemId)).toMatchObject({ state: 'REQUESTED' });
    expect(await onOrderQuantity(ordered.catalogItemId)).toBe(1);

    await call('post', `/purchase-orders/${ordered.poId}/receive`)
      .send({ items: [{ itemId: ordered.itemId, quantity: 1 }] })
      .expect(201);

    expect(await entry(ordered.itemId)).toMatchObject({ state: 'ARRIVED' });
    const late = await answer(ordered.itemId, 'CONFIRMED').expect(409);
    expect(late.body.code).toBe('PART_CANCELLATION_ARRIVED');
    await call('post', `/part-cancellations/${ordered.itemId}/decide`)
      .send({ decision: 'ACKNOWLEDGE' })
      .expect(204);
    expect(await entry(ordered.itemId)).toBeUndefined();
  });

  it('WHEN the supplier confirms THEN the part is no longer expected and the cost note stays on the order', async () => {
    const ordered = await orderedJob();
    await cancelJob(ordered.orderId);
    await requestByPhone(ordered.itemId).expect(204);

    await answer(ordered.itemId, 'CONFIRMED').expect(204);

    expect(await onOrderQuantity(ordered.catalogItemId)).toBe(0);
    expect(await entry(ordered.itemId)).toBeUndefined();
    expect(
      await entry(ordered.itemId, `?purchaseOrderId=${ordered.poId}`),
    ).toMatchObject({
      state: 'CONFIRMED',
      quantity: '1',
      costAmount: '12.5',
      costNote: 'Restocking fee',
    });
    // AUT-3294: the supplier confirmed it, so there is nothing left to tell them.
    const order = await db().purchaseOrder.findFirstOrThrow({
      where: { id: ordered.poId },
    });
    expect(order.supplier_change_pending).toBe(false);
  });

  it('WHEN a line is partly received THEN only the open quantity is cancelled', async () => {
    const ordered = await orderedJob(4);
    await call('post', `/purchase-orders/${ordered.poId}/receive`)
      .send({ items: [{ itemId: ordered.itemId, quantity: 1 }] })
      .expect(201);
    await requestByPhone(ordered.itemId).expect(204);
    expect(await entry(ordered.itemId)).toMatchObject({ quantity: '3' });

    await answer(ordered.itemId, 'CONFIRMED').expect(204);

    const row = await db().purchaseOrderItem.findFirstOrThrow({
      where: { id: ordered.itemId },
    });
    expect(row.quantity.toString()).toBe('1');
    expect(row.quantity_received.toString()).toBe('1');
    expect(await onOrderQuantity(ordered.catalogItemId)).toBe(0);
  });

  it('WHEN the supplier refuses THEN the line stays and the parts department reads it once', async () => {
    const ordered = await orderedJob();
    await cancelJob(ordered.orderId);
    await requestByPhone(ordered.itemId).expect(204);

    await answer(ordered.itemId, 'REFUSED').expect(204);

    expect(await onOrderQuantity(ordered.catalogItemId)).toBe(1);
    expect(await entry(ordered.itemId)).toMatchObject({ state: 'REFUSED' });
    await answer(ordered.itemId, 'CONFIRMED').expect(409);
  });

  it('WHEN the order was never sent THEN cancelling the job changes the draft without a message', async () => {
    const ordered = await orderedJob(1, false);

    await cancelJob(ordered.orderId);

    await call('get', `/purchase-orders/${ordered.poId}`).expect(404);
    expect(await entry(ordered.itemId)).toBeUndefined();
    expect(
      await db().partCancellation.count({
        where: { purchase_order_item_id: ordered.itemId },
      }),
    ).toBe(0);
  });

  const decide = (itemId: string, body: Record<string, string>) =>
    call('post', `/part-cancellations/${itemId}/decide`).send(body);

  it('WHEN another job is only short of the same part THEN the ordered line moves to it', async () => {
    const ordered = await orderedJob();
    await cancelJob(ordered.orderId);
    const waiting = await job(ordered.catalogItemId, 1);
    const draft = await call(
      'get',
      `/part-cancellations/${ordered.itemId}/request-draft`,
    ).expect(200);
    expect(draft.body).toMatchObject({
      channel: 'EMAIL',
      recipientEmail: 'parts@vendor.test',
      waitingJobs: [{ workshopTaskLineItemId: waiting.lineId }],
    });

    await decide(ordered.itemId, {
      decision: 'REASSIGN',
      workshopTaskLineItemId: waiting.lineId,
    }).expect(204);

    expect(
      await db().partsReservation.findFirstOrThrow({
        where: { workshop_task_line_item_id: waiting.lineId },
      }),
    ).toMatchObject({
      purchase_order_item_id: ordered.itemId,
      status: 'ORDERED',
    });
    expect(await entry(ordered.itemId)).toBeUndefined();

    // The second job falls through too: the part is up for a decision again.
    await cancelJob(waiting.orderId);
    expect(await entry(ordered.itemId)).toMatchObject({
      state: 'OPEN',
      abandoned: true,
    });
    await decide(ordered.itemId, { decision: 'KEEP_STOCK' }).expect(204);
    expect(await entry(ordered.itemId)).toBeUndefined();
  });

  it('WHEN the part is kept for stock THEN the entry leaves the parts list', async () => {
    const ordered = await orderedJob();
    await cancelJob(ordered.orderId);

    await decide(ordered.itemId, { decision: 'KEEP_STOCK' }).expect(204);

    expect(await entry(ordered.itemId)).toBeUndefined();
    expect(await onOrderQuantity(ordered.catalogItemId)).toBe(1);
  });

  it('WHEN a sent order has two lines THEN a confirmation removes only the cancelled one', async () => {
    const first = await part();
    const second = await part();
    const cancelled = await job(first.id, 1);
    const kept = await job(second.id, 1);
    const po = await call('post', '/parts-requisitions/order')
      .send({
        vendorId,
        items: [cancelled, kept].map(({ lineId }) => ({
          workshopTaskLineItemId: lineId,
          quantity: 1,
          unitCost: 10,
        })),
      })
      .expect(201);
    const poId = po.body.id as string;
    await call('post', `/purchase-orders/${poId}/mark-as-sent`).expect(200);
    await cancelJob(cancelled.orderId);
    const line = await db().purchaseOrderItem.findFirstOrThrow({
      where: { purchase_order_id: poId, catalog_item_id: first.id },
    });
    await requestByPhone(line.id).expect(204);

    await answer(line.id, 'CONFIRMED').expect(204);

    expect(await onOrderQuantity(first.id)).toBe(0);
    expect(await onOrderQuantity(second.id)).toBe(1);
    // AUT-3294: the supplier confirmed it, so there is nothing left to tell them.
    const order = await db().purchaseOrder.findFirstOrThrow({
      where: { id: poId },
    });
    expect(order.supplier_change_pending).toBe(false);
  });

  it('WHEN the whole order is cancelled THEN an open request leaves the parts list', async () => {
    const ordered = await orderedJob();
    await cancelJob(ordered.orderId);
    await requestByPhone(ordered.itemId).expect(204);

    await call('post', `/purchase-orders/${ordered.poId}/cancel`)
      .send({ reason: 'Vendor cannot deliver' })
      .expect(200);

    expect(await entry(ordered.itemId)).toBeUndefined();
  });

  it('WHEN the clerk keeps a counter part on the sales page THEN the parts list drops it', async () => {
    const item = await part();
    const customer = await db().customer.create({
      data: {
        tenant_id: tenant.tenantId,
        type: 'PRIVATE',
        first_name: 'Erika',
        last_name: 'Musterfrau',
      },
    });
    const salesOrder = await db().salesOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        order_number: 'SO-4593-1',
        customer_id: customer.id,
        status: 'CANCELLED',
        total_amount: 20,
      },
    });
    const order = await db().purchaseOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        vendor_id: vendorId,
        order_number: 'PO-4593-COUNTER',
        status: 'SENT',
        sent_at: new Date(),
      },
    });
    const line = await db().purchaseOrderItem.create({
      data: {
        tenant_id: tenant.tenantId,
        purchase_order_id: order.id,
        catalog_item_id: item.id,
        quantity: 1,
        unit_cost: 10,
        sales_order_id: salesOrder.id,
      },
    });
    await call('post', '/part-cancellations/wish')
      .send({ purchaseOrderItemIds: [line.id], wish: 'CANCEL' })
      .expect(204);
    expect(await entry(line.id)).toMatchObject({ state: 'OPEN' });

    await call('post', `/counter-parts/cancellations/${line.id}`)
      .send({ decision: 'KEEP_STOCK' })
      .expect(204);

    expect(await entry(line.id)).toBeUndefined();
    await requestByPhone(line.id).expect(409);
  });

  it('WHEN a phone request has no name THEN it is refused and nothing is recorded', async () => {
    const ordered = await orderedJob();
    await cancelJob(ordered.orderId);

    const refused = await call(
      'post',
      `/part-cancellations/${ordered.itemId}/request`,
    )
      .send({ channel: 'PHONE' })
      .expect(400);

    expect(refused.body.code).toBe('PART_CANCELLATION_CONTACT_REQUIRED');
    expect(await entry(ordered.itemId)).toMatchObject({ state: 'OPEN' });
  });

  const patchLine = (poId: string, itemId: string, quantity: number) =>
    request(app.getHttpServer())
      .patch(`/api/purchase-orders/${poId}/items/${itemId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ quantity });
  /** A second line without a job: the job line is then not the order's last one. */
  const addFreeLine = async (poId: string) => {
    const item = await part();
    await call('post', `/purchase-orders/${poId}/items`)
      .send({ items: [{ catalogItemId: item.id, quantity: 1 }] })
      .expect(201);
    return item;
  };
  const sliceOf = (lineId: string) =>
    db().partsReservation.findFirstOrThrow({
      where: { workshop_task_line_item_id: lineId, kind: 'REQUISITION' },
    });
  const shortageLineIds = async (orderId: string) =>
    (
      await call(
        'get',
        `/parts-requisitions/shortages?workshopOrderId=${orderId}`,
      ).expect(200)
    ).body.data.map(
      (row: { workshopTaskLineItemId: string }) => row.workshopTaskLineItemId,
    ) as string[];
  const onHand = async (catalogItemId: string) => {
    const rows = await db().inventoryStock.findMany({
      where: { catalog_item_id: catalogItemId },
      include: { location: true },
    });
    return Object.fromEntries(
      rows.map((row) => [row.location.code, Number(row.quantity_on_hand)]),
    );
  };

  it('WHEN a job line is raised from 4 to 10 THEN the job keeps 4 and the surplus is stock (AUT-3293)', async () => {
    const ordered = await orderedJob(4);
    const warehouse = await db().storageLocation.findFirstOrThrow({
      where: { code: 'WH-4593' },
    });
    await db().storageLocation.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        code: 'TOTE-4593',
        name: 'Tote',
        type: 'staging_tote',
        parent_id: warehouse.id,
      },
    });

    await patchLine(ordered.poId, ordered.itemId, 10).expect(200);
    await call('post', `/purchase-orders/${ordered.poId}/receive`)
      .send({ items: [{ itemId: ordered.itemId, quantity: 10 }] })
      .expect(201);

    const slice = await sliceOf(ordered.lineId);
    expect([
      slice.quantity.toString(),
      slice.quantity_received.toString(),
      slice.quantity_staged.toString(),
    ]).toEqual(['4', '4', '4']);
    const lines = await db().purchaseReceiptLine.findMany({
      where: { purchase_order_item_id: ordered.itemId },
    });
    expect(lines.map((line) => Number(line.quantity)).sort()).toEqual([4, 6]);
    const stock = await onHand(ordered.catalogItemId);
    expect(stock['TOTE-4593']).toBe(4);
    expect(Object.values(stock).sort()).toEqual([4, 6]);

    const receipt = await db().purchaseReceipt.findFirstOrThrow({
      where: { purchase_order_id: ordered.poId },
    });
    await call(
      'post',
      `/purchase-orders/${ordered.poId}/receipts/${receipt.id}/reverse`,
    )
      .send({ reason: 'Wrong delivery' })
      .expect(204);
    const line = await db().purchaseOrderItem.findFirstOrThrow({
      where: { id: ordered.itemId },
    });
    expect(line.quantity_received.toString()).toBe('0');
    expect((await sliceOf(ordered.lineId)).quantity_staged.toString()).toBe(
      '0',
    );
    const left = Object.values(await onHand(ordered.catalogItemId));
    expect(left.reduce((sum, value) => sum + value, 0)).toBe(0);
  });

  it('WHEN the job share arrives without a free tote THEN the open surplus is not "no longer needed" and the line keeps it (AUT-3293)', async () => {
    // No free tote: the job share is reserved on the general bin instead.
    await db().storageLocation.updateMany({
      where: { tenant_id: tenant.tenantId, type: 'staging_tote' },
      data: { deletedAt: new Date() },
    });
    const ordered = await orderedJob(4);
    await patchLine(ordered.poId, ordered.itemId, 10).expect(200);
    await call('post', `/purchase-orders/${ordered.poId}/receive`)
      .send({ items: [{ itemId: ordered.itemId, quantity: 2 }] })
      .expect(201);

    const refused = await patchLine(ordered.poId, ordered.itemId, 3).expect(
      409,
    );
    expect(refused.body).toMatchObject({
      code: 'PURCHASE_ORDER_ITEM_RESERVED',
      quantity: '4',
    });

    await call('post', `/purchase-orders/${ordered.poId}/receive`)
      .send({ items: [{ itemId: ordered.itemId, quantity: 2 }] })
      .expect(201);
    expect((await sliceOf(ordered.lineId)).quantity.toString()).toBe('0');
    const listed = await call('get', '/part-cancellations').expect(200);
    expect(JSON.stringify(listed.body)).not.toContain(ordered.itemId);
  });

  it('WHEN a job line is lowered or deleted after sending THEN the refusal names the job (AUT-3293)', async () => {
    const ordered = await orderedJob(4);
    const order = await db().workshopOrder.findFirstOrThrow({
      where: { id: ordered.orderId },
    });

    const lowered = await patchLine(ordered.poId, ordered.itemId, 3).expect(
      409,
    );
    expect(lowered.body).toMatchObject({
      code: 'PURCHASE_ORDER_ITEM_RESERVED',
      orderNumber: order.order_number,
      quantity: '4',
    });
    const second = await addFreeLine(ordered.poId);
    const deleted = await request(app.getHttpServer())
      .delete(`/api/purchase-orders/${ordered.poId}/items/${ordered.itemId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(409);
    expect(deleted.body).toMatchObject({
      code: 'PURCHASE_ORDER_ITEM_RESERVED_SENT',
      orderNumber: order.order_number,
    });
  });

  it('WHEN one sent line is cancelled with a reason THEN the other stays ordered and the demand returns (AUT-3293)', async () => {
    const ordered = await orderedJob(2);
    const second = await addFreeLine(ordered.poId);
    expect(await shortageLineIds(ordered.orderId)).not.toContain(
      ordered.lineId,
    );

    await requestByPhone(ordered.itemId)
      .send({ reason: 'Customer declined' })
      .expect(204);
    expect(
      await entry(ordered.itemId, `?purchaseOrderId=${ordered.poId}`),
    ).toMatchObject({ state: 'REQUESTED', reason: 'Customer declined' });
    await answer(ordered.itemId, 'CONFIRMED').expect(204);

    expect(await onOrderQuantity(ordered.catalogItemId)).toBe(0);
    expect(await onOrderQuantity(second.id)).toBe(1);
    expect(await shortageLineIds(ordered.orderId)).toContain(ordered.lineId);
  });

  it('WHEN a technician calls the cancellation routes THEN every one is refused', async () => {
    const tech = await createRoleBearer(
      app,
      prisma,
      tenant,
      siteId,
      TenantMemberRole.TECH,
    );
    const id = '00000000-0000-4000-8000-000000004593';
    await call('get', '/part-cancellations', tech).expect(403);
    await call('get', '/part-cancellations/on-order', tech).expect(403);
    await call('post', '/part-cancellations/wish', tech).send({}).expect(403);
    await call('get', `/part-cancellations/${id}/request-draft`, tech).expect(
      403,
    );
    for (const action of ['request', 'answer', 'decide']) {
      await call('post', `/part-cancellations/${id}/${action}`, tech)
        .send({})
        .expect(403);
    }
  });

  it('WHEN a job with two parts on one order is cancelled THEN it waits for the first reservation without holding the second', async () => {
    const [first, second] = [await part(), await part()];
    const created = await job(first.id, 1);
    const { workshop_task_id: taskId } =
      await db().workshopTaskLineItem.findFirstOrThrow({
        where: { id: created.lineId },
      });
    const secondLine = await db().workshopTaskLineItem.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_task_id: taskId,
        type: 'PART',
        part_execution_status: 'PENDING_PICK',
        item_no: 'KIT-B',
        description: 'Flywheel',
        quantity: 1,
        unit_price: 20,
        catalog_item_id: second.id,
      },
    });
    const lineIds = [created.lineId, secondLine.id];
    await call('post', '/parts-requisitions/order')
      .send({
        vendorId,
        items: lineIds.map((id) => ({
          workshopTaskLineItemId: id,
          quantity: 1,
          unitCost: 10,
        })),
      })
      .expect(201);
    const [low, high] = await db().partsReservation.findMany({
      where: { workshop_task_line_item_id: { in: lineIds } },
      orderBy: { id: 'asc' },
    });
    // Rewritten rows move behind the others, so an unsorted read returns the lower id last.
    await db().workshopTaskLineItem.update({
      where: { id: low.workshop_task_line_item_id },
      data: { description: 'Moved' },
    });
    await db().partsReservation.update({
      where: { id: low.id },
      data: { updatedAt: new Date() },
    });

    // A purchase order change locks the reservations by id. `NOWAIT` fails at once when the job already holds the other.
    let pending: Promise<request.Response> | undefined;
    await db().$transaction(
      async (tx) => {
        await tx.$queryRaw`
          SELECT id FROM parts_reservations
          WHERE tenant_id = ${tenant.tenantId} AND id = ${low.id}
          FOR UPDATE`;
        pending = call('post', `/workshop/orders/${created.orderId}/cancel`)
          .send({ reason: 'DUPLICATE' })
          .then((response) => response);
        await waitForBlockedLock(prisma);
        await tx.$queryRaw`
          SELECT id FROM parts_reservations
          WHERE tenant_id = ${tenant.tenantId} AND id = ${high.id}
          FOR UPDATE NOWAIT`;
      },
      { timeout: 20_000 },
    );

    expect((await pending!).status).toBe(200);
    const order = await db().workshopOrder.findFirstOrThrow({
      where: { id: created.orderId },
    });
    expect(order.status).toBe('CANCELLED');
  });

  it.each([
    { change: 'cancelled', before: 'SCHEDULED', after: 'CANCELLED' },
    { change: 'reopened', before: 'CANCELLED', after: 'SCHEDULED' },
  ])(
    'WHEN a job with a part is $change while it is worked on THEN it waits without holding the order',
    async ({ before, after }) => {
      const { orderId } = await orderedJob();
      if (before === 'CANCELLED') await cancelJob(orderId);

      const response = await sendWhileWorkHoldsTask(
        {
          prisma,
          tenantPrisma: db(),
          tenantId: tenant.tenantId,
          workshopOrderId: orderId,
        },
        () =>
          before === 'CANCELLED'
            ? call('post', `/workshop/orders/${orderId}/reopen-cancelled`)
            : call('post', `/workshop/orders/${orderId}/cancel`).send({
                reason: 'DUPLICATE',
              }),
      );

      expect(response.status).toBe(200);
      const order = await db().workshopOrder.findFirstOrThrow({
        where: { id: orderId },
      });
      expect(order.status).toBe(after);
    },
  );

  describe('while a receipt or a job cancellation holds the reservation of the line', () => {
    type Ordered = Awaited<ReturnType<typeof orderedJob>>;
    const cases: Array<{
      name: string;
      sent: boolean;
      prepare?: (ordered: Ordered) => Promise<unknown>;
      send: (ordered: Ordered) => request.Test;
      status: number;
      /** Null: the order is gone. */
      orderStatus: string | null;
    }> = [
      {
        name: 'cancels the sent order',
        sent: true,
        send: ({ poId }) =>
          call('post', `/purchase-orders/${poId}/cancel`).send({
            reason: 'Vendor cannot deliver',
          }),
        status: 200,
        orderStatus: 'CANCELLED',
      },
      {
        name: 'stores the cancellation the supplier confirmed',
        sent: true,
        prepare: ({ itemId }) => requestByPhone(itemId).expect(204),
        send: ({ itemId }) => answer(itemId, 'CONFIRMED'),
        status: 204,
        orderStatus: 'CANCELLED',
      },
      {
        name: 'marks the draft as sent',
        sent: false,
        send: ({ poId }) =>
          call('post', `/purchase-orders/${poId}/mark-as-sent`),
        status: 200,
        orderStatus: 'SENT',
      },
      {
        name: 'deletes the draft',
        sent: false,
        send: ({ poId }) => call('delete', `/purchase-orders/${poId}`),
        status: 200,
        orderStatus: null,
      },
      {
        name: 'deletes the line of the draft',
        sent: false,
        send: ({ poId, itemId }) =>
          call('delete', `/purchase-orders/${poId}/items/${itemId}`),
        status: 200,
        orderStatus: 'DRAFT',
      },
      {
        name: 'orders one more piece on the draft',
        sent: false,
        prepare: ({ lineId }) =>
          db().workshopTaskLineItem.update({
            where: { id: lineId },
            data: { quantity: 2 },
          }),
        send: ({ poId, lineId }) =>
          call('post', '/parts-requisitions/order').send({
            vendorId,
            purchaseOrderId: poId,
            items: [
              { workshopTaskLineItemId: lineId, quantity: 1, unitCost: 10 },
            ],
          }),
        status: 201,
        orderStatus: 'DRAFT',
      },
    ];

    it.each(cases)(
      '$name',
      async ({ sent, prepare, send, status, orderStatus }) => {
        const ordered = await orderedJob(1, sent);
        await prepare?.(ordered);

        const response = await sendWhileReceiptHoldsReservation(
          {
            prisma,
            tenantPrisma: db(),
            tenantId: tenant.tenantId,
            purchaseOrderId: ordered.poId,
            itemId: ordered.itemId,
          },
          () => send(ordered),
        );

        expect(response.status).toBe(status);
        const order = await db().purchaseOrder.findFirst({
          where: { id: ordered.poId },
        });
        expect(order?.status ?? null).toBe(orderStatus);
      },
    );
  });
});
