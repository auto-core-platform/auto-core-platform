import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { sendWhileWorkHoldsTask } from './helpers/workshop-lock-order.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  purgeTestInventoryTransactions,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

describe('Goods receipt without a purchase order (e2e, AUT-4595)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let tenantId: string;
  let siteId: string;
  let vendorId: string;
  let vehicleId: string;
  let authorization = '';
  let sequence = 0;
  const api = () => request(app.getHttpServer());
  const today = () => new Date().toISOString().slice(0, 10);

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'aut4595');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authorization = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
    await purgeTestInventoryTransactions(basePrisma, tenantId);
    siteId = (await prisma.site.findFirstOrThrow({ where: { code: 'MAIN' } }))
      .id;
    const warehouse = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: 'WH-4595',
        name: 'Warehouse',
        type: 'warehouse',
      },
    });
    await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: 'WH-4595-GEN',
        name: 'General',
        type: 'bin',
        parent_id: warehouse.id,
      },
    });
    vendorId = (
      await prisma.vendor.create({
        data: {
          tenant_id: tenantId,
          name: 'Counter wholesaler',
          email: 'counter@vendor.test',
          account_number: 'AUT4595',
        },
      })
    ).id;
    vehicleId = (
      await prisma.vehicle.create({
        data: { tenant_id: tenantId, make: 'VW', model: 'Golf', year: 2020 },
      })
    ).id;
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app, basePrisma);
  });

  const createPart = () => {
    sequence += 1;
    return prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `HOSE-${sequence}`,
        name: 'Coolant hose',
        cost_price: 8,
        retail_price: 20,
      },
    });
  };

  const createJob = async (withTask = true) => {
    sequence += 1;
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        order_number: `WO-4595-${sequence}`,
        site_id: siteId,
        vehicle_id: vehicleId,
        status: 'IN_PROGRESS',
        odometer: 1000,
        fuel_level: 50,
      },
    });
    if (withTask) {
      await prisma.workshopTask.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: order.id,
          title: 'Cooling',
        },
      });
    }
    return order.id;
  };

  const receipt = (body: Record<string, unknown>, bearer = authorization) =>
    api()
      .post('/api/purchase-orders/direct-receipt')
      .set('Authorization', bearer)
      .send({ vendorId, receivedOn: today(), ...body });

  const check = (body: Record<string, unknown>, bearer = authorization) =>
    api()
      .post('/api/purchase-orders/direct-receipt/check')
      .set('Authorization', bearer)
      .send({ vendorId, ...body });

  const itemOf = (orderId: string) =>
    prisma.purchaseOrderItem.findFirstOrThrow({
      where: { purchase_order_id: orderId },
    });

  const unbilled = async () =>
    (
      await api()
        .get(`/api/vendors/${vendorId}/unbilled-receipts`)
        .set('Authorization', authorization)
        .expect(200)
    ).body as Array<Record<string, unknown>>;

  it('WHEN a hose is received for a job without a price THEN it is ordered, received and reserved, and the bill sets the cost', async () => {
    const part = await createPart();
    const jobId = await createJob();

    const created = await receipt({
      deliveryNoteNumber: 'LS-1001',
      workshopOrderId: jobId,
      lines: [{ catalogItemId: part.id, quantity: 1 }],
    }).expect(201);
    const orderId = created.body.orders[0].id as string;

    const order = await prisma.purchaseOrder.findFirstOrThrow({
      where: { id: orderId },
    });
    expect(order).toMatchObject({ status: 'COMPLETED', without_order: true });
    expect(order.sent_at).not.toBeNull();
    const item = await itemOf(orderId);
    expect(item).toMatchObject({
      price_missing_at_receipt: true,
      cost_estimated: true,
    });
    expect(Number(item.unit_cost)).toBe(8);
    const reservation = await prisma.partsReservation.findFirstOrThrow({
      where: {
        tenant_id: tenantId,
        workshop_task_line_item: {
          workshop_task: { workshop_order_id: jobId },
        },
        status: { not: 'CANCELLED' },
      },
      include: { workshop_task_line_item: true },
    });
    expect(Number(reservation.quantity)).toBe(1);
    expect(reservation.workshop_task_line_item.catalog_item_id).toBe(part.id);
    // AUT-4693: an order screen opened before the receipt must get a conflict, not drop the new line.
    const task = await prisma.workshopTask.findFirstOrThrow({
      where: { tenant_id: tenantId, workshop_order_id: jobId },
    });
    expect(task.line_items_version).toBe(1);

    const offered = (await unbilled()).find(
      (row) => row.purchaseOrderItemId === item.id,
    );
    expect(offered).toMatchObject({
      deliveryNoteNumbers: ['LS-1001'],
      priceEstimated: true,
      quantityPending: 1,
    });

    const bill = await api()
      .post('/api/purchase-invoices')
      .set('Authorization', authorization)
      .send({
        vendorId,
        vendorInvoiceNumber: 'M-4595-1',
        invoiceDate: today(),
        dueDate: today(),
        items: [
          {
            purchaseOrderItemId: item.id,
            description: 'Coolant hose',
            quantity: 1,
            unitPrice: 9.5,
          },
        ],
      })
      .expect(201);
    await api()
      .patch(`/api/purchase-invoices/${bill.body.id}/post`)
      .set('Authorization', authorization)
      .expect(200);
    expect(await itemOf(orderId)).toMatchObject({ cost_estimated: false });
    expect(Number((await itemOf(orderId)).unit_cost)).toBe(9.5);

    await api()
      .patch(`/api/purchase-invoices/${bill.body.id}/cancel`)
      .set('Authorization', authorization)
      .send({ reason: 'Falsche Rechnung' })
      .expect(200);
    expect(await itemOf(orderId)).toMatchObject({ cost_estimated: true });
  });

  it('WHEN an open order holds the part THEN the check offers it, and choosing it books there instead of a new order', async () => {
    const part = await createPart();
    const existing = await api()
      .post('/api/purchase-orders')
      .set('Authorization', authorization)
      .send({
        vendorId,
        items: [{ catalogItemId: part.id, quantity: 2, unitCost: 7 }],
      })
      .expect(201);
    const found = await check({ catalogItemIds: [part.id] }).expect(200);
    expect(found.body.openLines).toEqual([
      expect.objectContaining({
        purchaseOrderId: existing.body.id,
        openQuantity: 2,
        jobOrderNumber: null,
        salesOrderNumber: null,
        unitCost: 7,
      }),
    ]);
    const before = await prisma.purchaseOrder.count({
      where: { tenant_id: tenantId },
    });

    const booked = await receipt({
      deliveryNoteNumber: 'LS-1002',
      lines: [
        {
          catalogItemId: part.id,
          quantity: 2,
          // The order line has a cost, so the typed one does not replace it.
          unitCost: 9,
          purchaseOrderItemId: found.body.openLines[0].purchaseOrderItemId,
        },
      ],
    }).expect(201);

    expect(booked.body.orders).toEqual([
      expect.objectContaining({ id: existing.body.id }),
    ]);
    expect(
      await prisma.purchaseOrder.count({ where: { tenant_id: tenantId } }),
    ).toBe(before);
    const item = await itemOf(existing.body.id);
    expect(Number(item.quantity_received)).toBe(2);
    expect(Number(item.unit_cost)).toBe(7);
  });

  it('WHEN the chosen order line has no cost THEN the typed one is stored and booked', async () => {
    const part = await createPart();
    const existing = await api()
      .post('/api/purchase-orders')
      .set('Authorization', authorization)
      .send({ vendorId, items: [{ catalogItemId: part.id, quantity: 1 }] })
      .expect(201);
    await prisma.purchaseOrderItem.updateMany({
      where: { tenant_id: tenantId, purchase_order_id: existing.body.id },
      data: { unit_cost: null },
    });

    await receipt({
      deliveryNoteNumber: 'LS-1007',
      lines: [
        {
          catalogItemId: part.id,
          quantity: 1,
          unitCost: 9.5,
          purchaseOrderItemId: (await itemOf(existing.body.id)).id,
        },
      ],
    }).expect(201);

    expect(Number((await itemOf(existing.body.id)).unit_cost)).toBe(9.5);
    const booked = await prisma.inventoryTransaction.findFirstOrThrow({
      where: { tenant_id: tenantId, item_id: part.id },
    });
    expect(Number(booked.cost_basis)).toBe(9.5);
  });

  it('WHEN 500 pieces are received at 0.034 THEN order line and stock booking keep 4 decimals (AUT-3264)', async () => {
    const part = await createPart();

    await receipt({
      deliveryNoteNumber: 'LS-3264',
      lines: [{ catalogItemId: part.id, quantity: 500, unitCost: 0.034 }],
    }).expect(201);

    const booked = await prisma.inventoryTransaction.findFirstOrThrow({
      where: { tenant_id: tenantId, item_id: part.id },
    });
    expect(booked.cost_basis?.toString()).toBe('0.034');
    const line = await prisma.purchaseOrderItem.findFirstOrThrow({
      where: { tenant_id: tenantId, catalog_item_id: part.id },
    });
    expect(line.unit_cost?.toString()).toBe('0.034');
  });

  it('WHEN the job is billed or worked on during the receipt THEN the receipt waits without holding site or order', async () => {
    const part = await createPart();
    const jobId = await createJob();

    const created = await sendWhileWorkHoldsTask(
      {
        prisma: basePrisma,
        tenantPrisma: prisma,
        tenantId,
        workshopOrderId: jobId,
      },
      () =>
        receipt({
          deliveryNoteNumber: 'LS-LOCK-1',
          workshopOrderId: jobId,
          lines: [{ catalogItemId: part.id, quantity: 1 }],
        }),
    );

    expect(created.status).toBe(201);
  });

  it('WHEN the receipt books on an open order with a line reserved for another job THEN it waits for work on that job without holding the site', async () => {
    const chosen = await createPart();
    const reserved = await createPart();
    const otherJobId = await createJob();
    const order = await api()
      .post('/api/purchase-orders')
      .set('Authorization', authorization)
      .send({
        vendorId,
        items: [
          { catalogItemId: chosen.id, quantity: 1, unitCost: 7 },
          { catalogItemId: reserved.id, quantity: 1, unitCost: 7 },
        ],
      })
      .expect(201);
    const itemFor = (catalogItemId: string) =>
      prisma.purchaseOrderItem.findFirstOrThrow({
        where: {
          tenant_id: tenantId,
          purchase_order_id: order.body.id,
          catalog_item_id: catalogItemId,
        },
      });
    const task = await prisma.workshopTask.findFirstOrThrow({
      where: { tenant_id: tenantId, workshop_order_id: otherJobId },
    });
    const line = await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: task.id,
        type: 'PART',
        part_execution_status: 'PENDING_PICK',
        item_no: reserved.sku,
        description: reserved.name,
        quantity: 1,
        unit_price: 20,
        catalog_item_id: reserved.id,
      },
    });
    await prisma.partsReservation.create({
      data: {
        tenant_id: tenantId,
        workshop_task_line_item_id: line.id,
        quantity: 1,
        kind: 'REQUISITION',
        status: 'ORDERED',
        purchase_order_item_id: (await itemFor(reserved.id)).id,
      },
    });
    const chosenItemId = (await itemFor(chosen.id)).id;

    const booked = await sendWhileWorkHoldsTask(
      {
        prisma: basePrisma,
        tenantPrisma: prisma,
        tenantId,
        workshopOrderId: otherJobId,
      },
      () =>
        receipt({
          deliveryNoteNumber: 'LS-LOCK-2',
          lines: [
            {
              catalogItemId: chosen.id,
              quantity: 1,
              purchaseOrderItemId: chosenItemId,
            },
          ],
        }),
    );

    expect(booked.status).toBe(201);
    expect(Number((await itemFor(chosen.id)).quantity_received)).toBe(1);
    expect(Number((await itemFor(reserved.id)).quantity_received)).toBe(0);
  });

  it('WHEN an open order line is chosen for a job THEN its part is reserved for the job, a part delivery is not', async () => {
    const whole = await createPart();
    const partly = await createPart();
    const jobId = await createJob();
    const existing = await api()
      .post('/api/purchase-orders')
      .set('Authorization', authorization)
      .send({
        vendorId,
        items: [
          { catalogItemId: whole.id, quantity: 1, unitCost: 7 },
          { catalogItemId: partly.id, quantity: 3, unitCost: 7 },
        ],
      })
      .expect(201);
    const found = await check({
      catalogItemIds: [whole.id, partly.id],
    }).expect(200);
    const openLineOf = (catalogItemId: string) =>
      (
        found.body.openLines as Array<{
          catalogItemId: string;
          purchaseOrderItemId: string;
        }>
      ).find((line) => line.catalogItemId === catalogItemId)!
        .purchaseOrderItemId;

    await receipt({
      deliveryNoteNumber: 'LS-1006',
      workshopOrderId: jobId,
      lines: [whole, partly].map((part) => ({
        catalogItemId: part.id,
        quantity: 1,
        purchaseOrderItemId: openLineOf(part.id),
      })),
    }).expect(201);

    const reservations = await prisma.partsReservation.findMany({
      where: {
        tenant_id: tenantId,
        purchase_order_item: { purchase_order_id: existing.body.id },
      },
    });
    expect(reservations.map((r) => r.purchase_order_item_id)).toEqual([
      openLineOf(whole.id),
    ]);
  });

  it('WHEN the open line belongs to a customer order THEN the check names that order', async () => {
    const part = await createPart();
    const customer = await prisma.customer.create({
      data: { tenant_id: tenantId, first_name: 'Sam', last_name: 'Counter' },
    });
    const salesOrder = await prisma.salesOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        customer_id: customer.id,
        order_number: 'SO-4595-1',
        total_amount: 20,
      },
    });
    const salesLine = await prisma.salesOrderItem.create({
      data: {
        tenant_id: tenantId,
        sales_order_id: salesOrder.id,
        catalog_item_id: part.id,
        quantity: 1,
        unit_price: 20,
        total: 20,
        description: 'Coolant hose',
      },
    });
    const existing = await api()
      .post('/api/purchase-orders')
      .set('Authorization', authorization)
      .send({
        vendorId,
        items: [{ catalogItemId: part.id, quantity: 1, unitCost: 7 }],
      })
      .expect(201);
    await prisma.purchaseOrderItem.updateMany({
      where: { tenant_id: tenantId, purchase_order_id: existing.body.id },
      data: {
        sales_order_id: salesOrder.id,
        sales_order_item_id: salesLine.id,
      },
    });

    const found = await check({ catalogItemIds: [part.id] }).expect(200);

    expect(found.body.openLines).toEqual([
      expect.objectContaining({ salesOrderNumber: 'SO-4595-1' }),
    ]);
  });

  it('WHEN the delivery note number was booked before THEN the check warns, and a repeated request books once', async () => {
    const part = await createPart();
    const body = {
      deliveryNoteNumber: 'LS-1003',
      lines: [{ catalogItemId: part.id, quantity: 1, unitCost: 4 }],
    };
    const send = () => receipt(body).set('Idempotency-Key', 'aut4595-retry-1');
    const first = await send().expect(201);
    const second = await send().expect(201);
    expect(second.body).toEqual(first.body);

    const found = await check({
      deliveryNoteNumber: ' ls-1003 ',
      catalogItemIds: [],
    }).expect(200);
    expect(found.body.duplicate).toMatchObject({
      purchaseOrderId: first.body.orders[0].id,
    });
  });

  it('WHEN the receipt is reversed THEN stock and received quantity go back, as for a normal receipt', async () => {
    const part = await createPart();
    const created = await receipt({
      deliveryNoteNumber: 'LS-1004',
      lines: [{ catalogItemId: part.id, quantity: 3, unitCost: 4 }],
    }).expect(201);
    const orderId = created.body.orders[0].id as string;
    const receipts = await api()
      .get(`/api/purchase-orders/${orderId}/receipts`)
      .set('Authorization', authorization)
      .expect(200);

    await api()
      .post(
        `/api/purchase-orders/${orderId}/receipts/${receipts.body[0].id}/reverse`,
      )
      .set('Authorization', authorization)
      .send({ reason: 'Falsches Teil' })
      .expect(204);

    expect(Number((await itemOf(orderId)).quantity_received)).toBe(0);
    const stock = await prisma.inventoryStock.findMany({
      where: { tenant_id: tenantId, catalog_item_id: part.id },
    });
    expect(stock.reduce((s, r) => s + Number(r.quantity_on_hand), 0)).toBe(0);
  });

  it('WHEN the job has no task or a part is listed twice THEN nothing is booked', async () => {
    const part = await createPart();
    const jobId = await createJob(false);
    const before = await prisma.purchaseOrder.count({
      where: { tenant_id: tenantId },
    });
    const noTask = await receipt({
      deliveryNoteNumber: 'LS-1005',
      workshopOrderId: jobId,
      lines: [{ catalogItemId: part.id, quantity: 1 }],
    }).expect(422);
    expect(noTask.body.code).toBe('DIRECT_RECEIPT_JOB_WITHOUT_TASK');
    await receipt({
      deliveryNoteNumber: 'LS-1006',
      lines: [
        { catalogItemId: part.id, quantity: 1 },
        { catalogItemId: part.id, quantity: 1 },
      ],
    }).expect(400);
    await receipt({ deliveryNoteNumber: 'LS-1007', lines: [] }).expect(400);
    expect(
      await prisma.purchaseOrder.count({ where: { tenant_id: tenantId } }),
    ).toBe(before);
  });

  it('WHEN a technician or accounting calls it THEN 403', async () => {
    const part = await createPart();
    for (const role of ['TECH', 'ACCOUNTING'] as const) {
      const bearer = await createMemberBearer(
        basePrisma,
        app.get(AuthService),
        tenant,
        role,
      );
      await receipt(
        {
          deliveryNoteNumber: 'LS-403',
          lines: [{ catalogItemId: part.id, quantity: 1 }],
        },
        bearer,
      ).expect(403);
      await check({ catalogItemIds: [part.id] }, bearer).expect(403);
    }
  });

  it('WHEN the supplier lacks the brand of the part THEN the receipt warns and books once confirmed (AUT-4351)', async () => {
    const [assigned, other] = await Promise.all(
      ['Assigned 4351', 'Other 4351'].map((name) =>
        prisma.brand.create({
          data: {
            tenant_id: tenantId,
            name,
            normalized_name: name.toLowerCase(),
            isPartManufacturer: true,
          },
        }),
      ),
    );
    const restricted = await prisma.vendor.create({
      data: {
        tenant_id: tenantId,
        name: 'Brand wholesaler',
        email: 'brand@vendor.test',
        account_number: 'AUT4351',
        supportedBrands: { connect: { id: assigned.id } },
      },
    });
    const part = await createPart();
    await prisma.catalogItem.update({
      where: { id: part.id },
      data: { brand_id: other.id },
    });
    const body = {
      vendorId: restricted.id,
      deliveryNoteNumber: 'LS-4351',
      lines: [{ catalogItemId: part.id, quantity: 1 }],
    };

    const warned = await receipt(body).expect(400);
    expect(warned.body.code).toBe('VENDOR_BRAND_NOT_SUPPORTED');
    await receipt({ ...body, confirmOtherBrands: true }).expect(201);
  });
});
