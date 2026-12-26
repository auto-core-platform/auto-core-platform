import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { GlobalExceptionFilter } from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
  type VehicleStockSuite,
} from './helpers/vehicle-stock-suite.js';
import { createMemberBearer } from './tenant-test-utils.js';

/** AUT-4413: a preparation order with labor needs an internal cost rate, and the user can enter it. */
describe('Stock preparation labor cost (AUT-4413 e2e)', () => {
  let suite: VehicleStockSuite;
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let owner: string;
  let sales: string;

  const api = (method: 'get' | 'post' | 'patch', url: string, as = owner) =>
    request(app.getHttpServer())[method](url).set('Authorization', as);

  beforeAll(async () => {
    suite = await createVehicleStockSuite({
      configureApp: (instance) =>
        instance.useGlobalFilters(new GlobalExceptionFilter()),
    });
    ({ app, prisma, tenantId } = suite);
    const { basePrisma } = suite;
    owner = `Bearer ${suite.authToken}`;
    const tenant = await basePrisma.tenant.findUniqueOrThrow({
      where: { id: tenantId },
    });
    sales = await createMemberBearer(
      basePrisma,
      app.get(AuthService),
      { tenantId, tenantName: tenant.name } as never,
      'SALES',
    );
    // The member works on the owner's site, so only the guard can say 403.
    // The first owner request creates the default site.
    await api('get', '/api/labor/categories').expect(200);
    const site = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    const member = await basePrisma.user.findFirstOrThrow({
      where: { firebaseUid: `e2e-sales-${tenantId}` },
    });
    await basePrisma.user.update({
      where: { id: member.id },
      data: { active_site_id: site.id },
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenantId,
        user_id: member.id,
        site_id: site.id,
        is_active: true,
      },
    });
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  async function createCategory(name: string): Promise<string> {
    const res = await api('post', '/api/labor/categories')
      .send({ name, default_hourly_rate: 100 })
      .expect(201);
    return res.body.id as string;
  }

  async function createOperation(code: string): Promise<string> {
    const res = await api('post', '/api/labor/operations')
      .send({ code, description: code, standardAw: 10, hourlyRate: 100 })
      .expect(201);
    return res.body.id as string;
  }

  async function startPrep(tag: string) {
    const { received } = await suite.createAndReceive({
      vin: vin(tag),
      sellerType: 'VENDOR',
    });
    const order = await api('post', '/api/workshop/orders')
      .send({
        vehicleId: received.vehicle_id,
        purpose: 'STOCK_PREP',
        odometer: 80000,
      })
      .expect(201);
    const task = await api(
      'post',
      `/api/workshop/orders/${order.body.id}/tasks`,
    )
      .send({ title: 'Preparation' })
      .expect(201);
    return {
      vehicleId: received.vehicle_id as string,
      orderId: order.body.id as string,
      taskId: task.body.id as string,
    };
  }

  const laborLine = (description: string, laborOperationId?: string) => ({
    type: 'LABOR',
    itemNo: description,
    description,
    qty: 2,
    unitPrice: 100,
    ...(laborOperationId ? { laborOperationId } : {}),
  });

  const saveLines = (
    prep: { orderId: string; taskId: string },
    items: object[],
    as = owner,
  ) =>
    api(
      'patch',
      `/api/workshop/orders/${prep.orderId}/tasks/${prep.taskId}/line-items`,
      as,
    ).send({ expectedLineItemsVersion: 0, items });

  const finish = (prep: { orderId: string; taskId: string }) =>
    api(
      'patch',
      `/api/workshop/orders/${prep.orderId}/tasks/${prep.taskId}`,
    ).send({ status: 'DONE' });

  it('WHEN labor has no rate THEN 409 names the lines, and after entering the rates the order completes and the ledger shows the labor', async () => {
    const operationId = await createOperation('AUT4413-OP');
    const categoryId = await createCategory('AUT-4413 free lines');
    const prep = await startPrep('RATE4413');
    await saveLines(prep, [
      laborLine('Polish car', operationId),
      laborLine('Free cleaning'),
    ]).expect(200);

    const refused = await finish(prep).expect(409);
    expect(refused.body.code).toBe('WORKSHOP_STOCK_PREP_LABOR_RATE_MISSING');
    expect(refused.body.params.lines).toContain('Polish car');
    expect(refused.body.params.lines).toContain('Free cleaning');

    await api('patch', `/api/labor/operations/${operationId}`)
      .send({ internalCost: 40 })
      .expect(200);
    await api('patch', `/api/labor/categories/${categoryId}`)
      .send({ default_internal_cost_rate: 30 })
      .expect(200);
    await api('patch', '/api/settings/catalog-providers')
      .send({ defaultLaborCategoryId: categoryId })
      .expect(200);

    await finish(prep).expect(200);
    // The tenant cleanup deletes categories, so the default has to be released first.
    await api('patch', '/api/settings/catalog-providers')
      .send({ defaultLaborCategoryId: null })
      .expect(200);

    const costs = await prisma.vehicleLedgerEntry.findMany({
      where: { vehicle_id: prep.vehicleId, entry_type: 'WORKSHOP_COST' },
    });
    expect(costs.map((entry) => Number(entry.amount))).toEqual([
      2 * 40 + 2 * 30,
    ]);
    const lines = await prisma.workshopTaskLineItem.findMany({
      where: { workshop_task_id: prep.taskId },
      orderBy: { description: 'asc' },
    });
    expect(lines.map((line) => Number(line.internal_cost_rate))).toEqual([
      30, 40,
    ]);
  });

  it('WHEN a member without the cost right reads labor data THEN no rate is returned and writing one is 403', async () => {
    const operationId = await createOperation('AUT4413-HIDDEN');
    const categoryId = await createCategory('AUT-4413 hidden');
    await api('patch', `/api/labor/operations/${operationId}`)
      .send({ internalCost: 45 })
      .expect(200);
    await api('patch', `/api/labor/categories/${categoryId}`)
      .send({ default_internal_cost_rate: 35 })
      .expect(200);

    const ownerView = await api('get', `/api/labor/operations/${operationId}`);
    expect(ownerView.body.internalCost).toBe(45);

    const operation = await api(
      'get',
      `/api/labor/operations/${operationId}`,
      sales,
    ).expect(200);
    expect(operation.body).not.toHaveProperty('internalCost');
    const categories = await api('get', '/api/labor/categories', sales).expect(
      200,
    );
    expect(JSON.stringify(categories.body)).not.toContain(
      'default_internal_cost_rate',
    );

    await api('patch', `/api/labor/operations/${operationId}`, sales)
      .send({ internalCost: 1 })
      .expect(403);
    await api('patch', `/api/labor/categories/${categoryId}`, sales)
      .send({ default_internal_cost_rate: 1 })
      .expect(403);
    await api('post', '/api/labor/operations', sales)
      .send({
        code: 'AUT4413-CREATE',
        description: 'Create with cost',
        standardAw: 10,
        hourlyRate: 100,
        internalCost: 1,
      })
      .expect(403);
    await api('post', '/api/labor/categories', sales)
      .send({ name: 'AUT-4413 sales', default_internal_cost_rate: 1 })
      .expect(403);
    await api('patch', `/api/labor/categories/${categoryId}`, sales)
      .send({ sort_order: 3 })
      .expect(403); // AUT-3453: SALES only reads labor categories
  });

  it('WHEN a member without the cost right adds an operation line THEN the rate is stored but not returned', async () => {
    const operationId = await createOperation('AUT4413-SALES');
    await api('patch', `/api/labor/operations/${operationId}`)
      .send({ internalCost: 45 })
      .expect(200);
    const prep = await startPrep('HIDE4413');
    const saved = await saveLines(
      prep,
      [laborLine('Sales line', operationId)],
      sales,
    ).expect(200);
    expect(saved.body.tasks[0].lineItems[0]).not.toHaveProperty(
      'internalCostRate',
    );
    const stored = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { workshop_task_id: prep.taskId },
    });
    expect(Number(stored.internal_cost_rate)).toBe(45);

    // Cost or margin would give the rate away: cost divided by the hours of the line.
    const url = `/api/workshop/orders/${prep.orderId}`;
    const salesOrder = await api('get', url, sales).expect(200);
    expect(salesOrder.body.labor_summary.line_items[0]).toMatchObject({
      cost: null,
      margin: null,
    });
    expect(salesOrder.body.labor_summary.totals).toMatchObject({
      cost: null,
      margin: null,
      margin_percent: null,
    });
    expect(salesOrder.body.labor_summary.has_cost_data).toBe(false);
    const ownerOrder = await api('get', url).expect(200);
    expect(ownerOrder.body.labor_summary.line_items[0].cost).toBe(90);
    expect(ownerOrder.body.labor_summary.totals.cost).toBe(90);

    // Both bodies also carry the raw line rows with the column name.
    const vehicleUrl = `/api/vehicles/${prep.vehicleId}`;
    const salesVehicle = await api('get', vehicleUrl, sales).expect(200);
    for (const response of [salesOrder, salesVehicle]) {
      const body = JSON.stringify(response.body);
      expect(body).toContain('Sales line');
      expect(body).not.toContain('internal_cost_rate');
      expect(body).not.toContain('internalCostRate');
    }
    const ownerVehicle = await api('get', vehicleUrl).expect(200);
    for (const response of [ownerOrder, ownerVehicle]) {
      expect(JSON.stringify(response.body)).toContain('"internal_cost_rate"');
    }
  });

  it('AUT-4682: WHEN a fee line has no cost THEN finishing is refused, and the entered 600.00 raise the car cost by 600.00', async () => {
    const prep = await startPrep('FEE4682');
    await saveLines(prep, [
      {
        type: 'FEE',
        itemNo: 'PAINT',
        description: 'Paint job',
        qty: 1,
        unitPrice: 700,
      },
    ]).expect(200);
    const carCost = async () =>
      Number(
        (
          await prisma.vehicle.findFirstOrThrow({
            where: { id: prep.vehicleId },
          })
        ).stock_cost_basis,
      );
    const before = await carCost();

    const refused = await finish(prep).expect(409);
    expect(refused.body.code).toBe('WORKSHOP_STOCK_PREP_FEE_COST_MISSING');
    expect(refused.body.params.lines).toBe('Paint job');

    const url = `/api/workshop/orders/${prep.orderId}/fee-costs`;
    const listed = await api('get', url).expect(200);
    const [line] = listed.body.lines as Array<{ lineId: string }>;
    await request(app.getHttpServer())
      .put(url)
      .set('Authorization', owner)
      .send({ lines: [{ lineId: line.lineId, cost: 600 }] })
      .expect(200, { lines: [] });
    await finish(prep).expect(200);

    expect(await carCost()).toBe(before + 600);
    const entries = await prisma.vehicleLedgerEntry.findMany({
      where: { workshop_order_id: prep.orderId },
    });
    expect(entries).toEqual([
      expect.objectContaining({
        entry_type: 'ADJUSTMENT',
        cost_category: 'OTHER',
        notes: 'Paint job',
      }),
    ]);
    expect(Number(entries[0].amount)).toBe(600);
  });
});
