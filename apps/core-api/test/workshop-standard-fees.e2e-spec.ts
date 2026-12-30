import { AsyncResource } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { TenantContextStorage } from '../src/common/services/tenant-context.storage.js';
import {
  WorkshopTaskService,
  type NewTaskWithLines,
} from '../src/workshop/workshop-task-service.commands.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { waitForBlockedLock } from './helpers/pg-lock-wait.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { createRoleBearer } from './helpers/role-session.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Standard fees on workshop orders (AUT-4070, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let tenantId: string;
  let adminBearer: string;
  let customerId: string;
  let legalEntityId: string;
  let siteId: string;
  let oilId: string;
  let tyreId: string;
  let operationId: string;
  const writerFlag = process.env.INVOICE_BRANDING_WRITER_ENABLED;

  const send = (
    method: 'get' | 'post' | 'patch',
    url: string,
    bearer = adminBearer,
  ) => request(app.getHttpServer())[method](url).set('Authorization', bearer);

  const feeBody = (extra: Record<string, unknown> = {}) => ({
    legalEntityId,
    name: `Altölentsorgung ${randomUUID().slice(0, 6)}`,
    netPrice: 0.8,
    taxRate: 20,
    chargeBasis: 'PER_UNIT',
    triggers: [{ kind: 'PART', refId: oilId }],
    ...extra,
  });

  async function createFee(extra: Record<string, unknown> = {}) {
    const response = await send('post', '/api/standard-fees')
      .send(feeBody(extra))
      .expect(201);
    return response.body as { id: string; name: string };
  }

  /** Each test sees only its own fees. */
  const hideFees = () =>
    prisma.standardFee.updateMany({
      where: { tenant_id: tenantId },
      data: { is_active: false, triggers: [] },
    });

  async function orderWithTask() {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        vin: `WVW${randomUUID().replace(/-/g, '').slice(0, 14).toUpperCase()}`,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        customer_id: customerId,
      },
    });
    const order = await send('post', '/api/workshop/orders')
      .send({
        customerId,
        vehicleId: vehicle.id,
        odometer: 1000,
        fuelLevel: 50,
      })
      .expect(201);
    const orderId = order.body.id as string;
    const task = await send('post', `/api/workshop/orders/${orderId}/tasks`)
      .send({ title: 'Service' })
      .expect(201);
    return { orderId, taskId: task.body.id as string };
  }

  type ApiLine = {
    id: string;
    type: string;
    itemNo: string;
    description: string;
    qty: number;
    unitPrice: number;
    catalogItemId?: string | null;
    standardFeeAuto?: boolean;
  };

  /** Saves the lines of a task on top of its current version. */
  async function save(orderId: string, taskId: string, items: unknown[]) {
    const task = await prisma.workshopTask.findFirstOrThrow({
      where: { id: taskId, tenant_id: tenantId },
    });
    const response = await send(
      'patch',
      `/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`,
    )
      .send({ expectedLineItemsVersion: task.line_items_version, items })
      .expect(200);
    return (
      response.body.tasks as Array<{ id: string; lineItems: ApiLine[] }>
    ).find((entry) => entry.id === taskId)!.lineItems;
  }

  const keep = (line: ApiLine, extra: Record<string, unknown> = {}) => ({
    id: line.id,
    type: line.type,
    itemNo: line.itemNo,
    description: line.description,
    qty: line.qty,
    unitPrice: line.unitPrice,
    ...extra,
  });

  const partLine = (catalogItemId: string, qty: number) => ({
    type: 'PART',
    itemNo: 'PART',
    description: 'Part',
    qty,
    unitPrice: 10,
    catalogItemId,
  });

  const fees = (lines: ApiLine[]) =>
    lines.filter((line) => line.type === 'FEE');

  beforeAll(async () => {
    process.env.INVOICE_BRANDING_WRITER_ENABLED = 'true';
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'aut-4070');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    adminBearer = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
    await seedReadySellerAndAccountingProfile(basePrisma, tenantId);
    customerId = (await seedInvoiceReadyCustomer(basePrisma, tenantId)).id;
    await prisma.financeSettings.upsert({
      where: { tenant_id: tenantId },
      update: { split_invoicing_enabled: true },
      create: {
        tenant_id: tenantId,
        workshop_order_prefix: 'WO-FEE-',
        split_invoicing_enabled: true,
      },
    });
    const site = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    siteId = site.id;
    legalEntityId = site.legal_entity_id;
    const item = async (name: string, unit: string) =>
      (
        await prisma.catalogItem.create({
          data: {
            tenant_id: tenantId,
            sku: `FEE-${randomUUID().slice(0, 8)}`,
            name,
            unit,
            retail_price: 10,
          },
        })
      ).id;
    oilId = await item('Motor oil', 'l');
    tyreId = await item('Tyre', 'pcs');
    operationId = (
      await prisma.laborOperation.create({
        data: {
          tenant_id: tenantId,
          code: 'BATT',
          description: 'Battery change',
          standard_aw: 1,
          hourly_rate: 90,
        },
      })
    ).id;
  });

  afterEach(async () => {
    await hideFees();
  });

  afterAll(async () => {
    if (basePrisma && tenantId)
      await cleanupTestTenantGraph(basePrisma, tenantId);
    if (app) await teardownTestApp(app);
    if (writerFlag === undefined) {
      delete process.env.INVOICE_BRANDING_WRITER_ENABLED;
    } else {
      process.env.INVOICE_BRANDING_WRITER_ENABLED = writerFlag;
    }
  });

  it('adds 3.60 net for 4.5 l oil at 0.80 per litre and follows the quantity', async () => {
    const fee = await createFee();
    const { orderId, taskId } = await orderWithTask();

    let lines = await save(orderId, taskId, [partLine(oilId, 4.5)]);

    expect(fees(lines)).toEqual([
      expect.objectContaining({
        description: fee.name,
        qty: 4.5,
        unitPrice: 0.8,
        standardFeeAuto: true,
      }),
    ]);
    expect(fees(lines)[0].qty * fees(lines)[0].unitPrice).toBeCloseTo(3.6);

    const [part] = lines.filter((line) => line.type === 'PART');
    lines = await save(orderId, taskId, [
      keep(part, { qty: 2 }),
      ...fees(lines).map((line) => keep(line)),
    ]);
    expect(fees(lines).map((line) => line.qty)).toEqual([2]);
  });

  it('charges tyres per piece, one line for two tyre lines, and stops after a hand change', async () => {
    await createFee({
      chargeBasis: 'PER_PIECE',
      triggers: [{ kind: 'PART', refId: tyreId }],
    });
    const { orderId, taskId } = await orderWithTask();

    let lines = await save(orderId, taskId, [
      partLine(tyreId, 3),
      partLine(tyreId, 1),
    ]);
    expect(fees(lines).map((line) => line.qty)).toEqual([4]);

    const parts = lines.filter((line) => line.type === 'PART');
    lines = await save(orderId, taskId, [
      keep(parts[0], { qty: 2 }),
      keep(parts[1]),
      keep(fees(lines)[0], { qty: 6 }),
    ]);
    expect(fees(lines)[0]).toMatchObject({ qty: 6 });
    expect(fees(lines)[0].standardFeeAuto).toBeUndefined();

    lines = await save(orderId, taskId, [keep(fees(lines)[0])]);
    expect(fees(lines).map((line) => line.qty)).toEqual([6]);
  });

  it('removes the untouched fee with its trigger', async () => {
    await createFee({
      chargeBasis: 'PER_ORDER',
      triggers: [{ kind: 'LABOR_OPERATION', refId: operationId }],
    });
    const { orderId, taskId } = await orderWithTask();
    let lines = await save(orderId, taskId, [
      {
        type: 'LABOR',
        itemNo: 'BATT',
        description: 'Battery change',
        qty: 1,
        unitPrice: 90,
        laborOperationId: operationId,
      },
    ]);
    expect(fees(lines)).toHaveLength(1);

    lines = await save(orderId, taskId, [keep(fees(lines)[0])]);

    expect(lines).toEqual([]);
  });

  it('does not bring a removed fee back after saving or on the invoice', async () => {
    const fee = await createFee();
    const { orderId, taskId } = await orderWithTask();
    let lines = await save(orderId, taskId, [partLine(oilId, 4)]);
    const [part] = lines.filter((line) => line.type === 'PART');

    lines = await save(orderId, taskId, [keep(part)]);
    expect(fees(lines)).toEqual([]);
    lines = await save(orderId, taskId, [keep(part, { qty: 5 })]);
    expect(fees(lines)).toEqual([]);

    await prisma.workshopTaskLineItem.updateMany({
      where: { workshop_task_id: taskId, type: 'PART' },
      data: { part_execution_status: 'CONSUMED' },
    });
    await send('patch', `/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .send({ status: 'DONE', estimateOverrideReason: 'Synthetic approval' })
      .expect(200);
    const draft = await send('post', '/api/invoices/drafts')
      .send({ workshopOrderId: orderId })
      .expect(201);
    expect(JSON.stringify(draft.body)).not.toContain(fee.name);
  });

  it('keeps the price of existing orders when the setting changes, and uses the site price on new ones', async () => {
    const fee = await createFee();
    const first = await orderWithTask();
    const before = await save(first.orderId, first.taskId, [
      partLine(oilId, 1),
    ]);
    expect(fees(before)[0].unitPrice).toBe(0.8);

    await send('patch', `/api/standard-fees/${fee.id}`)
      .send(
        feeBody({
          netPrice: 1.5,
          siteSettings: [{ siteId, netPrice: 2, disabled: false }],
        }),
      )
      .expect(200);

    const after = await save(
      first.orderId,
      first.taskId,
      before.map((line) => keep(line, line.type === 'PART' ? { qty: 2 } : {})),
    );
    expect(fees(after)[0]).toMatchObject({ unitPrice: 0.8, qty: 2 });

    const second = await orderWithTask();
    const fresh = await save(second.orderId, second.taskId, [
      partLine(oilId, 1),
    ]);
    expect(fees(fresh)[0].unitPrice).toBe(2);
  });

  it('adds no fee for internal work or at a site that switched it off', async () => {
    const fee = await createFee();
    const { orderId, taskId } = await orderWithTask();
    let lines = await save(orderId, taskId, [
      { ...partLine(oilId, 1), costBearer: 'INTERNAL' },
    ]);
    expect(fees(lines)).toEqual([]);

    await send('patch', `/api/standard-fees/${fee.id}`)
      .send(
        feeBody({ siteSettings: [{ siteId, netPrice: null, disabled: true }] }),
      )
      .expect(200);
    const other = await orderWithTask();
    lines = await save(other.orderId, other.taskId, [partLine(oilId, 1)]);
    expect(fees(lines)).toEqual([]);
    const available = await send('get', '/api/standard-fees/available').expect(
      200,
    );
    expect(available.body).toEqual([]);
  });

  it('changes the fee on another task without holding the order row while that task is in work', async () => {
    await createFee();
    const { orderId, taskId } = await orderWithTask();
    await save(orderId, taskId, [partLine(oilId, 2)]);
    const added = await send('post', `/api/workshop/orders/${orderId}/tasks`)
      .send({ title: 'Second service' })
      .expect(201);
    const otherTaskId = added.body.id as string;
    await save(orderId, otherTaskId, [partLine(oilId, 3)]);
    const feeOnFirstTask = () =>
      prisma.workshopTaskLineItem.findFirstOrThrow({
        where: { tenant_id: tenantId, workshop_task_id: taskId, type: 'FEE' },
      });
    expect(Number((await feeOnFirstTask()).quantity)).toBe(5);

    // A mechanic action holds the task with the fee, then takes the order row.
    const response = await whileTaskIsHeld(
      taskId,
      { table: 'workshop_orders', id: orderId },
      () =>
        send('patch', `/api/workshop/orders/${orderId}/tasks/${otherTaskId}`)
          .send({ costBearer: 'INTERNAL' })
          .then((result) => result),
    );

    expect(response.status).toBe(200);
    expect(Number((await feeOnFirstTask()).quantity)).toBe(2);
  }, 30_000);

  /** Holds the task, starts the write, and checks once it waits that it has not locked `free` yet. */
  async function whileTaskIsHeld<T>(
    heldTaskId: string,
    free: { table: 'workshop_orders' | 'workshop_tasks'; id: string },
    start: () => Promise<T>,
  ): Promise<T> {
    // Bound here: a service called inside the holder's transaction would join it and never wait.
    const startOutside = AsyncResource.bind(start);
    let pending: Promise<T> | undefined;
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`
          SELECT id FROM workshop_tasks
          WHERE tenant_id = ${tenantId} AND id = ${heldTaskId}
          FOR UPDATE`;
        pending = startOutside();
        await Promise.race([
          waitForBlockedLock(basePrisma),
          pending.then((result) => {
            throw new Error(
              `finished without waiting for the task: ${JSON.stringify(result)}`,
            );
          }),
        ]);
        await tx.$queryRaw`
          SELECT id FROM ${Prisma.raw(free.table)}
          WHERE tenant_id = ${tenantId} AND id = ${free.id}
          FOR UPDATE NOWAIT`;
      },
      { timeout: 20_000 },
    );
    return pending!;
  }

  it('creates several tasks with lines without holding the order row while a task is in work', async () => {
    const { orderId, taskId } = await orderWithTask();
    const lines = [partLine(tyreId, 1)] as NewTaskWithLines['items'];

    const created = await whileTaskIsHeld(
      taskId,
      { table: 'workshop_orders', id: orderId },
      () =>
        // No route takes several tasks for an existing order, the estimate copy calls the service.
        TenantContextStorage.run(() => {
          TenantContextStorage.setUser({
            userId: tenant.firebaseUid,
            email: tenant.email,
            tenantId,
            activeSiteId: siteId,
            role: 'ADMIN',
          });
          return app.get(WorkshopTaskService).createTasksWithLines(orderId, [
            { title: 'Tyres front', items: lines },
            { title: 'Tyres rear', items: lines },
          ]);
        }),
    );

    expect(created).toHaveLength(2);
  }, 30_000);

  it('sorts tasks without holding one of them while another is in work', async () => {
    const { orderId, taskId } = await orderWithTask();
    const added = await send('post', `/api/workshop/orders/${orderId}/tasks`)
      .send({ title: 'Second service' })
      .expect(201);
    // Asked for against the id order, in which every other writer locks.
    const [low, high] = [taskId, added.body.id as string].sort();

    const response = await whileTaskIsHeld(
      low,
      { table: 'workshop_tasks', id: high },
      () =>
        send('patch', `/api/workshop/orders/${orderId}/task-order`)
          .send({ taskIds: [high, low] })
          .then((result) => result),
    );

    expect(response.status).toBe(200);
    const sorted = await prisma.workshopTask.findMany({
      where: { tenant_id: tenantId, workshop_order_id: orderId },
      orderBy: { position: 'asc' },
      select: { id: true },
    });
    expect(sorted.map((task) => task.id)).toEqual([high, low]);
  }, 30_000);

  it('adds a fee picked from the search as a normal line', async () => {
    const fee = await createFee({ triggers: [] });
    const available = await send('get', '/api/standard-fees/available').expect(
      200,
    );
    expect(available.body).toEqual([
      { id: fee.id, name: fee.name, netPrice: 0.8, taxRate: 20 },
    ]);
    const { orderId, taskId } = await orderWithTask();

    const lines = await save(orderId, taskId, [
      {
        type: 'FEE',
        itemNo: 'GEB',
        description: fee.name,
        qty: 1,
        unitPrice: 0.8,
        standardFeeId: fee.id,
      },
    ]);

    const [stored] = await prisma.workshopTaskLineItem.findMany({
      where: { workshop_task_id: taskId },
    });
    expect(stored).toMatchObject({
      standard_fee_id: fee.id,
      standard_fee_auto: false,
    });
    expect(Number(stored.tax_rate)).toBe(20);
    expect(lines).toHaveLength(1);
  });

  it('lists no fees for a fresh company and rejects unknown values', async () => {
    const empty = await send(
      'get',
      `/api/standard-fees?legalEntityId=${randomUUID()}`,
    ).expect(200);
    expect(empty.body).toEqual([]);
    await send('post', '/api/standard-fees')
      .send(feeBody({ taxRate: 7 }))
      .expect(400);
    await send('post', '/api/standard-fees')
      .send(feeBody({ triggers: [{ kind: 'PART', refId: randomUUID() }] }))
      .expect(400);
  });

  it.each([
    ['SALES', 403, 403, 403, 200],
    ['ACCOUNTING', 200, 403, 403, 403],
    ['TECH', 403, 403, 403, 403],
  ] as const)(
    'role %s: list %i, create %i, change %i, available %i',
    async (role, listStatus, createStatus, updateStatus, availableStatus) => {
      // `available` is a site route: the member needs a site.
      const token = await createRoleBearer(
        app,
        basePrisma,
        tenant,
        siteId,
        role,
      );
      const bearer = `Bearer ${token}`;
      await send(
        'get',
        `/api/standard-fees?legalEntityId=${legalEntityId}`,
        bearer,
      ).expect(listStatus);
      await send('post', '/api/standard-fees', bearer)
        .send(feeBody())
        .expect(createStatus);
      await send('patch', `/api/standard-fees/${randomUUID()}`, bearer)
        .send(feeBody())
        .expect(updateStatus);
      await send('get', '/api/standard-fees/available', bearer).expect(
        availableStatus,
      );
    },
  );
});
