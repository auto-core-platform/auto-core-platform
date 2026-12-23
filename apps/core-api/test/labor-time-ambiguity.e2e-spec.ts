import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Labor time ambiguity (e2e, AUT-4329)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let token: string;
  let customerId: string;
  let vehicleId: string;
  let operationId: string;
  let otherOperationId: string;
  let orders = 0;

  const api = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'aut4329');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    token = createTestAuthToken(app.get(AuthService), tenant);

    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Synthetic',
        last_name: 'Customer',
        type: 'PRIVATE',
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      },
    });
    customerId = customer.id;
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'Volkswagen',
        model: 'Golf VII',
        year: 2015,
        vin: `VIN-4329-${Date.now()}`,
        customer_id: customerId,
      },
    });
    vehicleId = vehicle.id;
    const operation = (code: string) =>
      prisma.laborOperation.create({
        data: {
          tenant_id: tenant.tenantId,
          code,
          description: `Synthetic ${code}`,
          standard_aw: 10,
          hourly_rate: 100,
        },
      });
    operationId = (await operation('AMB-1')).id;
    otherOperationId = (await operation('AMB-2')).id;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  beforeEach(async () => {
    await prisma.laborFitment.deleteMany({
      where: { tenant_id: tenant.tenantId },
    });
  });

  const fitment = (
    standard_aw: number,
    data: {
      year_from?: number;
      year_to?: number;
      engine_code?: string;
      labor_operation_id?: string;
    } = {},
  ) =>
    prisma.laborFitment.create({
      data: {
        tenant_id: tenant.tenantId,
        labor_operation_id: operationId,
        make: 'Volkswagen',
        model: 'Golf VII',
        standard_aw,
        ...data,
      },
    });

  const resolve = async () =>
    (
      await api()
        .get(`/api/labor/operations/${operationId}/resolved`)
        .query({ vehicleId })
        .set(auth())
        .expect(200)
    ).body;

  it('uses the time of several equally good entries that agree', async () => {
    await fitment(22, { year_from: 2012, year_to: 2016 });
    await fitment(22, { year_from: 2014, year_to: 2019 });

    expect(await resolve()).toMatchObject({
      standardAw: 22,
      timeSource: 'FITMENT',
    });
  });

  it('returns the candidates instead of a value when overlapping years differ', async () => {
    const early = await fitment(22, { year_from: 2012, year_to: 2016 });
    const late = await fitment(30, { year_from: 2014, year_to: 2019 });

    const body = await resolve();

    expect(body).toMatchObject({
      standardAw: null,
      standardHours: null,
      timeSource: 'AMBIGUOUS',
      ambiguityReason: 'SEVERAL_TIMES',
    });
    expect(body.candidates).toEqual([
      expect.objectContaining({
        fitmentId: early.id,
        model: 'Golf VII',
        yearFrom: 2012,
        yearTo: 2016,
        standardAw: 22,
      }),
      expect.objectContaining({ fitmentId: late.id, standardAw: 30 }),
    ]);

    const order = await createOrder();
    const search = await api()
      .get('/api/catalog/search')
      .query({ q: 'AMB-1', workshopOrderId: order })
      .set(auth())
      .expect(200);
    expect(search.body.labor[0]).toMatchObject({
      standardAw: null,
      standardHours: null,
      timeSource: 'AMBIGUOUS',
    });
    expect(search.body.labor[0].candidates).toHaveLength(2);
  });

  it('names the missing engine code as the reason', async () => {
    await fitment(22, { engine_code: 'CJSA' });

    expect(await resolve()).toMatchObject({
      standardAw: null,
      timeSource: 'AMBIGUOUS',
      ambiguityReason: 'ENGINE_CODE_MISSING',
      candidates: [
        expect.objectContaining({ fitmentId: null, standardAw: 10 }),
        expect.objectContaining({ engineCode: 'CJSA', standardAw: 22 }),
      ],
    });
  });

  /** A vehicle holds one open order, so each order gets its own like vehicle. */
  async function createOrder(): Promise<string> {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'Volkswagen',
        model: 'Golf VII',
        year: 2015,
        vin: `VIN-4329-O-${(orders += 1)}-${Date.now()}`,
        customer_id: customerId,
      },
    });
    const response = await api()
      .post('/api/workshop/orders')
      .set(auth())
      .send({
        customerId,
        vehicleId: vehicle.id,
        odometer: 1000,
        fuelLevel: 50,
      })
      .expect(201);
    return response.body.id as string;
  }

  async function createTask(orderId: string): Promise<string> {
    const response = await api()
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set(auth())
      .send({ title: 'Synthetic task' })
      .expect(201);
    return response.body.id as string;
  }

  const chosenLine = (standardTimeFitmentId: string) => ({
    type: 'LABOR',
    itemNo: 'AMB-1',
    description: 'Synthetic AMB-1',
    qty: 3,
    unitPrice: 100,
    laborOperationId: operationId,
    standardAw: 3,
    standardTimeSource: 'CHOSEN',
    standardTimeFitmentId,
  });

  it('stores where a chosen time comes from and audits the choice', async () => {
    const chosen = await fitment(30);
    const orderId = await createOrder();
    const taskId = await createTask(orderId);
    const url = `/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`;

    const saved = await api()
      .patch(url)
      .set(auth())
      .send({ expectedLineItemsVersion: 0, items: [chosenLine(chosen.id)] })
      .expect(200);

    const line = saved.body.tasks[0].lineItems[0];
    expect(line.standardTimeSource).toBe('CHOSEN');
    const audits = await prisma.auditLog.findMany({
      where: {
        tenant_id: tenant.tenantId,
        entity_id: line.id,
        source: 'workshop.labor-time.chosen',
      },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0].actor_user_id).not.toBeNull();
    expect(audits[0].after).toMatchObject({
      standard_time_source: 'CHOSEN',
      standard_time_fitment_id: chosen.id,
      fitment_standard_aw: '30.00',
    });

    // A later save without the field keeps the stored source.
    const resaved = await api()
      .patch(url)
      .set(auth())
      .send({
        expectedLineItemsVersion: 1,
        items: [
          {
            id: line.id,
            type: 'LABOR',
            itemNo: 'AMB-1',
            description: 'Synthetic AMB-1',
            qty: 4,
            unitPrice: 100,
          },
        ],
      })
      .expect(200);
    expect(resaved.body.tasks[0].lineItems[0].standardTimeSource).toBe(
      'CHOSEN',
    );
  });

  it('rejects a chosen time on a line without an operation', async () => {
    const chosen = await fitment(30);
    const orderId = await createOrder();
    const taskId = await createTask(orderId);

    await api()
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
      .set(auth())
      .send({
        expectedLineItemsVersion: 0,
        items: [{ ...chosenLine(chosen.id), laborOperationId: undefined }],
      })
      .expect(400);
  });

  it('rejects a chosen fitment of another operation', async () => {
    const foreign = await fitment(30, { labor_operation_id: otherOperationId });
    const orderId = await createOrder();
    const taskId = await createTask(orderId);

    await api()
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
      .set(auth())
      .send({ expectedLineItemsVersion: 0, items: [chosenLine(foreign.id)] })
      .expect(400);

    expect(
      await prisma.workshopTaskLineItem.count({
        where: { tenant_id: tenant.tenantId, workshop_task_id: taskId },
      }),
    ).toBe(0);
  });
});
