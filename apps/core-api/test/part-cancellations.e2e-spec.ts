import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { TenantMemberRole } from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  activateTestSite,
  createRoleBearer,
  teardownTestSuite,
} from './helpers/role-session.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';

interface Entry {
  purchaseOrderItemId: string;
  state: string;
  sourceType: string | null;
  sourceId: string | null;
  quantity: string;
  wish: string | null;
  costAmount: string | null;
}

describe('Parts on order of a cancelled job (AUT-4593, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let token: string;
  let siteId: string;
  let vendorId: string;
  let customerId: string;
  let vehicleId: string;
  let sequence = 0;

  const db = () => createTenantAwarePrisma(prisma, tenant.tenantId);
  const call = (
    method: 'get' | 'post' | 'put' | 'patch',
    path: string,
    bearer = token,
  ) =>
    request(app.getHttpServer())
      [method](`/api${path}`)
      .set('Authorization', `Bearer ${bearer}`);

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    tenant = await createTestTenant(prisma, 'aut4593');
    token = createTestAuthToken(app.get(AuthService), tenant);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    await activateTestSite(prisma, tenant, siteId);
    const warehouse = await db().storageLocation.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        code: 'WH-4593',
        name: 'Warehouse',
        type: 'warehouse',
      },
    });
    await db().storageLocation.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        code: 'BIN-4593',
        name: 'Bin',
        type: 'bin',
        parent_id: warehouse.id,
      },
    });
    vendorId = (
      await db().vendor.create({
        data: {
          tenant_id: tenant.tenantId,
          name: 'Clutch vendor',
          email: 'clutch@vendor.test',
          account_number: 'AUT4593',
        },
      })
    ).id;
    customerId = (
      await db().customer.create({
        data: {
          tenant_id: tenant.tenantId,
          type: 'PRIVATE',
          first_name: 'Erika',
          last_name: 'Musterfrau',
        },
      })
    ).id;
    vehicleId = (
      await db().vehicle.create({
        data: {
          tenant_id: tenant.tenantId,
          make: 'VW',
          model: 'Golf',
          year: 2020,
          customer_id: customerId,
        },
      })
    ).id;
  });

  afterAll(async () => {
    await teardownTestSuite(app, prisma, tenant);
  });

  const catalogItem = () => {
    sequence += 1;
    return db().catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `CLUTCH-${sequence}`,
        name: 'Clutch kit',
        cost_price: 10,
        retail_price: 20,
      },
    });
  };

  /** A scheduled job with one part line of `quantity` of the article. */
  const job = async (itemId: string, quantity: number) => {
    sequence += 1;
    const order = await db().workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        order_number: `WO-4593-${sequence}`,
        site_id: siteId,
        vehicle_id: vehicleId,
        status: 'SCHEDULED',
        odometer: 1000,
        fuel_level: 50,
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
        item_no: 'CLUTCH',
        description: 'Clutch kit',
        quantity,
        unit_price: 20,
        catalog_item_id: itemId,
      },
    });
    return { orderId: order.id, lineId: line.id };
  };

  /** A job whose part is on a supplier order, sent unless `draft`. */
  const orderedJob = async (quantity = 1, { draft = false } = {}) => {
    const item = await catalogItem();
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
    if (!draft) {
      await call('post', `/purchase-orders/${poId}/mark-as-sent`).expect(200);
    }
    return {
      ...created,
      itemId: item.id,
      poId,
      poItemId: po.body.items[0].id as string,
    };
  };
  type Job = Awaited<ReturnType<typeof orderedJob>>;

  const cancelJob = (target: Job) =>
    call('post', `/workshop/orders/${target.orderId}/cancel`)
      .send({})
      .expect(200);

  const entries = async (query = '') =>
    (await call('get', `/part-cancellations${query}`).expect(200))
      .body as Entry[];
  const entryOf = async (target: Job) =>
    (await entries()).find(
      (entry) => entry.purchaseOrderItemId === target.poItemId,
    );

  const requestByPhone = (target: Job) =>
    call('post', '/part-cancellations/requests').send({
      purchaseOrderItemIds: [target.poItemId],
      method: 'PHONE',
      contactName: 'Herr Huber',
    });
  const answer = (target: Job, body: Record<string, unknown>) =>
    call('post', `/part-cancellations/${target.poItemId}/answer`).send(body);
  const receive = (target: Job, quantity: number) =>
    call('post', `/purchase-orders/${target.poId}/receive`).send({
      items: [{ itemId: target.poItemId, quantity }],
    });
  const expectedOnOrder = async (target: Job) => {
    const item = await call(
      'get',
      `/inventory/${target.itemId}`,
    ).expect(200);
    return item.body.quantity_on_order as number;
  };
  const poItem = (target: Job) =>
    db().purchaseOrderItem.findFirst({ where: { id: target.poItemId } });

  it('WHEN a job with one ordered part is cancelled THEN the parts department has an entry with the wish', async () => {
    const target = await orderedJob();

    const onOrder = await call(
      'get',
      `/part-cancellations/on-order?workshopOrderId=${target.orderId}`,
    ).expect(200);
    expect(onOrder.body).toEqual([
      expect.objectContaining({
        purchaseOrderItemId: target.poItemId,
        lineId: target.lineId,
        supplierName: 'Clutch vendor',
        state: 'ORDERED',
        quantity: '1',
      }),
    ]);
    await call('put', '/part-cancellations/wishes')
      .send({ purchaseOrderItemIds: [target.poItemId], wish: 'CANCEL' })
      .expect(204);
    // Only a wish: the job is still there, so there is nothing to decide yet.
    expect(await entryOf(target)).toBeUndefined();

    await cancelJob(target);

    expect(await entryOf(target)).toMatchObject({
      state: 'OPEN',
      wish: 'CANCEL',
      sourceType: 'WORKSHOP',
      sourceId: target.orderId,
      quantity: '1',
    });
  });

  it('WHEN goods arrive while the cancellation is requested THEN the receipt works and the request ends with a hint', async () => {
    const target = await orderedJob();
    await cancelJob(target);
    await requestByPhone(target).expect(204);
    expect((await entryOf(target))?.state).toBe('REQUESTED');
    expect(await expectedOnOrder(target)).toBe(1);

    await receive(target, 1).expect(201);

    expect((await entryOf(target))?.state).toBe('ARRIVED');
    const refused = await answer(target, { answer: 'CONFIRMED' }).expect(409);
    expect(refused.body.code).toBe('PART_CANCELLATION_GOODS_ARRIVED');
    await call('post', `/part-cancellations/${target.poItemId}/close`).expect(
      204,
    );
    expect(await entryOf(target)).toBeUndefined();
  });

  it('WHEN the supplier confirms THEN the part is no longer expected', async () => {
    const target = await orderedJob();
    await cancelJob(target);
    await requestByPhone(target).expect(204);

    await answer(target, {
      answer: 'CONFIRMED',
      costAmount: 12.5,
      costNote: 'Restocking',
    }).expect(204);

    expect(await expectedOnOrder(target)).toBe(0);
    expect(await entryOf(target)).toBeUndefined();
    const onOrderPage = await entries(`?purchaseOrderId=${target.poId}`);
    expect(onOrderPage).toEqual([]);
    const record = await db().purchaseLineCancellation.findFirstOrThrow({
      where: { purchase_order_id: target.poId },
    });
    expect(record.status).toBe('CONFIRMED');
    expect(record.cost_amount?.toString()).toBe('12.5');
    const po = await call('get', `/purchase-orders/${target.poId}`).expect(200);
    expect(po.body.status).toBe('CANCELLED');
  });

  it('WHEN a line is partly received THEN only the open quantity is cancelled', async () => {
    const target = await orderedJob(4);
    await receive(target, 1).expect(201);
    await cancelJob(target);

    expect((await entryOf(target))?.quantity).toBe('3');
    const preview = await call('post', '/part-cancellations/preview')
      .send({ purchaseOrderItemIds: [target.poItemId] })
      .expect(200);
    expect(preview.body.suggestedMethod).toBe('EMAIL');
    expect(preview.body.text).toContain('3 ');
    await requestByPhone(target).expect(204);
    await answer(target, { answer: 'CONFIRMED' }).expect(204);

    const line = await poItem(target);
    expect(line?.quantity.toString()).toBe('1');
    expect(line?.quantity_received.toString()).toBe('1');
    expect(await expectedOnOrder(target)).toBe(0);
  });

  it('WHEN the supplier declines THEN the line stays and is noted for stock', async () => {
    const target = await orderedJob();
    await cancelJob(target);
    await requestByPhone(target).expect(204);

    await answer(target, { answer: 'REJECTED' }).expect(204);

    expect((await entryOf(target))?.state).toBe('REJECTED');
    expect(await expectedOnOrder(target)).toBe(1);
    await call('post', `/part-cancellations/${target.poItemId}/close`).expect(
      204,
    );
    expect(await entryOf(target)).toBeUndefined();
  });

  it('WHEN a draft was never sent THEN it is changed without a message', async () => {
    const target = await orderedJob(1, { draft: true });
    await cancelJob(target);
    expect((await entryOf(target))?.state).toBe('OPEN');
    await requestByPhone(target).expect(409);

    await call('post', `/part-cancellations/${target.poItemId}/decision`)
      .send({ decision: 'CANCEL' })
      .expect(204);

    await call('get', `/purchase-orders/${target.poId}`).expect(404);
    expect(await entryOf(target)).toBeUndefined();
  });

  it('WHEN a sent line is to be removed directly THEN a request is required', async () => {
    const target = await orderedJob();
    await cancelJob(target);

    const refused = await call(
      'post',
      `/part-cancellations/${target.poItemId}/decision`,
    )
      .send({ decision: 'CANCEL' })
      .expect(409);
    expect(refused.body.code).toBe('PART_CANCELLATION_REQUEST_REQUIRED');
  });

  it('WHEN e-mail delivery is off THEN the e-mail request fails and nothing is recorded', async () => {
    const target = await orderedJob();
    await cancelJob(target);

    await call('post', '/part-cancellations/requests')
      .send({ purchaseOrderItemIds: [target.poItemId], method: 'EMAIL' })
      .expect(422);

    expect((await entryOf(target))?.state).toBe('OPEN');
  });

  it('WHEN a phone request has no name THEN it is refused', async () => {
    const target = await orderedJob();
    await cancelJob(target);

    await call('post', '/part-cancellations/requests')
      .send({ purchaseOrderItemIds: [target.poItemId], method: 'PHONE' })
      .expect(400);
  });

  it('WHEN the part is kept for stock THEN the entry is done and the order stays', async () => {
    const target = await orderedJob();
    await cancelJob(target);

    await call('post', `/part-cancellations/${target.poItemId}/decision`)
      .send({ decision: 'KEEP_STOCK' })
      .expect(204);

    expect(await entryOf(target)).toBeUndefined();
    expect(await expectedOnOrder(target)).toBe(1);
  });

  it('WHEN the part is marked for return THEN it stays listed until done', async () => {
    const target = await orderedJob();
    await cancelJob(target);

    await call('post', `/part-cancellations/${target.poItemId}/decision`)
      .send({ decision: 'RETURN' })
      .expect(204);

    await receive(target, 1).expect(201);
    expect((await entryOf(target))?.state).toBe('RETURN');
  });

  it('WHEN the part goes to another waiting job THEN the receipt is for that job', async () => {
    const target = await orderedJob();
    const waiting = await job(target.itemId, 1);
    await cancelJob(target);

    await call('post', `/part-cancellations/${target.poItemId}/decision`)
      .send({ decision: 'REASSIGN', workshopTaskLineItemId: waiting.lineId })
      .expect(204);

    expect(await entryOf(target)).toBeUndefined();
    await receive(target, 1).expect(201);
    // No tote on this job: the delivery is reserved for it at the general bin.
    const slices = await db().partsReservation.findMany({
      where: {
        workshop_task_line_item_id: waiting.lineId,
        status: { not: 'CANCELLED' },
      },
    });
    expect(slices.map((slice) => slice.quantity.toString())).toEqual(['1']);
    expect(slices[0].location_id).not.toBeNull();
  });

  it('WHEN a sent counter order line is cancelled THEN the supplier order waits for the parts department', async () => {
    const item = await catalogItem();
    const created = await call('post', '/sales-orders')
      .send({
        customer_id: customerId,
        items: [
          {
            catalog_item_id: item.id,
            description: 'Clutch kit',
            quantity: 2,
            unit_price: 20,
            tax_rate: 20,
          },
        ],
      })
      .expect(201);
    const salesOrderId = created.body.id as string;
    await call('patch', `/sales-orders/${salesOrderId}`)
      .send({ status: 'CONFIRMED' })
      .expect(200);
    const ordered = await call('post', '/counter-parts/supplier-orders')
      .send({
        vendorId,
        lines: [{ salesOrderItemId: created.body.items[0].id }],
      })
      .expect(201);
    const poId = ordered.body.purchaseOrderId as string;
    await call('post', `/purchase-orders/${poId}/mark-as-sent`).expect(200);
    await call('post', `/sales-orders/${salesOrderId}/cancel`)
      .send({ reason: 'Kunde storniert' })
      .expect(200);
    const line = await db().purchaseOrderItem.findFirstOrThrow({
      where: { purchase_order_id: poId },
    });

    await call('post', `/counter-parts/cancellations/${line.id}`)
      .send({ decision: 'CANCEL_ORDER' })
      .expect(204);

    const po = await call('get', `/purchase-orders/${poId}`).expect(200);
    expect(po.body.status).toBe('SENT');
    expect(
      (await entries()).find((entry) => entry.purchaseOrderItemId === line.id),
    ).toMatchObject({ state: 'OPEN', wish: 'CANCEL', sourceType: 'SALES' });
  });

  it('WHEN a technician opens the parts department routes THEN they are refused', async () => {
    const tech = await createRoleBearer(
      app,
      prisma,
      tenant,
      siteId,
      TenantMemberRole.TECH,
    );
    const target = await orderedJob();

    await call('get', '/part-cancellations', tech).expect(403);
    await call('put', '/part-cancellations/wishes', tech)
      .send({ purchaseOrderItemIds: [target.poItemId], wish: 'CANCEL' })
      .expect(403);
    await call('post', '/part-cancellations/requests', tech)
      .send({ purchaseOrderItemIds: [target.poItemId], method: 'TEXT' })
      .expect(403);
    await call('post', `/part-cancellations/${target.poItemId}/answer`, tech)
      .send({ answer: 'CONFIRMED' })
      .expect(403);
  });
});
