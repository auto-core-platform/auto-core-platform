import request from 'supertest';
import {
  createImportTestClient,
  setupImportE2eSuite,
} from './helpers/import-e2e-suite.js';

/** AUT-4338: import files carry decimal hours; ACP stores AW units. */
describe('Labor import hours (e2e)', () => {
  const suite = setupImportE2eSuite('aut4338-hours');
  const operations = createImportTestClient(suite, {
    entityType: 'LABOR_OPERATION',
    sourceSystem: 'synthetic-import',
    headers: [
      'external_id',
      'make',
      'code',
      'description',
      'standard_aw',
      'hourly_rate',
    ],
    auditEntityTypes: ['LaborOperation'],
  });
  const times = createImportTestClient(suite, {
    entityType: 'LABOR_STANDARD_TIME',
    sourceSystem: 'synthetic-import',
    headers: ['external_id', 'make', 'code', 'model', 'standard_aw'],
    auditEntityTypes: ['LaborFitment'],
  });
  const templateRows = createImportTestClient(suite, {
    entityType: 'LABOR_OPERATION',
    sourceSystem: 'synthetic-import',
    headers: [
      'external_id',
      'code',
      'description',
      'standard_aw',
      'hourly_rate',
      'fitment_make',
      'fitment_model',
    ],
    auditEntityTypes: ['LaborOperation'],
  });
  let brandId: number;

  beforeEach(async () => {
    const tenant_id = suite.tenant.tenantId;
    await suite.prisma.importSource.create({
      data: { tenant_id, key: 'synthetic-import', label: 'Synthetic Import' },
    });
    const brand = await suite.prisma.brand.create({
      data: {
        tenant_id,
        name: 'Example Make',
        normalized_name: 'EXAMPLEMAKE',
        isVehicleMake: true,
        isPartManufacturer: false,
      },
    });
    brandId = brand.id;
    // The make has its own minutes per AW (tenant default stays 6).
    const concern = await suite.prisma.catalogOemConcern.create({
      data: { tenant_id, code: 'STELLANTIS', aw_minutes: 5 },
    });
    await suite.prisma.catalogOemConcernMake.create({
      data: { tenant_id, concern_id: concern.id, brand_id: brandId },
    });
  });

  async function createVehicle(model: string): Promise<string> {
    const tenant_id = suite.tenant.tenantId;
    const customer = await suite.prisma.customer.create({
      data: {
        tenant_id,
        type: 'PRIVATE',
        first_name: 'Synthetic',
        last_name: 'Customer',
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      },
    });
    const vehicle = await suite.prisma.vehicle.create({
      data: {
        tenant_id,
        customer_id: customer.id,
        make: 'Example Make',
        make_brand_id: brandId,
        model,
        year: 2020,
        vin: `VIN4338${model.replace(/\W/g, '')}${Date.now()}`,
      },
    });
    return vehicle.id;
  }

  function authed(method: 'get' | 'post' | 'patch', url: string) {
    return request(suite.app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${suite.token}`);
  }

  /** The line as the order editor writes it: the operation's hours for this vehicle. */
  async function orderLine(operationId: string, vehicleId: string) {
    const resolved = await authed(
      'get',
      `/api/labor/operations/${operationId}/resolved?vehicleId=${vehicleId}`,
    ).expect(200);
    const vehicle = await suite.prisma.vehicle.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, id: vehicleId },
    });
    const order = await authed('post', '/api/workshop/orders')
      .send({
        customerId: vehicle.customer_id,
        vehicleId,
        odometer: 1000,
        fuelLevel: 50,
      })
      .expect(201);
    const task = await authed(
      'post',
      `/api/workshop/orders/${order.body.id}/tasks`,
    )
      .send({ title: 'Imported labor' })
      .expect(201);
    await authed(
      'patch',
      `/api/workshop/orders/${order.body.id}/tasks/${task.body.id}/line-items`,
    )
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'LABOR',
            itemNo: 'IMP-1',
            description: 'Imported labor',
            qty: resolved.body.standardHours,
            unitPrice: 100,
            laborOperationId: operationId,
            standardAw: resolved.body.standardAw,
          },
        ],
      })
      .expect(200);
    const line = await suite.prisma.workshopTaskLineItem.findFirstOrThrow({
      where: {
        tenant_id: suite.tenant.tenantId,
        workshop_task_id: task.body.id,
      },
    });
    return {
      quantity: Number(line.quantity),
      standardAw: Number(line.standard_aw),
    };
  }

  it('turns 1 hour in both files into 1 hour on an order line of a make with its own minutes per AW', async () => {
    const job = await operations.dryRun([
      {
        external_id: 'OP-1',
        make: 'Example Make',
        code: '001',
        description: 'Synthetic operation',
        standard_aw: '1,00',
        hourly_rate: '100,00',
      },
    ]);
    expect((await operations.rowsOf(job.id))[0]).toMatchObject({
      normalized: { standard_hours: 1, standard_aw: 12 },
      warnings: [],
    });
    await operations.applyJob(job.id);
    const [mapping] = await operations.mappings();

    const timeJob = await times.dryRun([
      {
        external_id: 'ST-1',
        make: 'Example Make',
        code: '001',
        model: 'Model A',
        standard_aw: '1,00',
      },
    ]);
    await times.applyJob(timeJob.id);

    for (const model of ['Model A', 'Model B']) {
      const vehicleId = await createVehicle(model);
      expect(await orderLine(mapping.entity_id, vehicleId)).toEqual({
        quantity: 1,
        standardAw: 12,
      });
    }
  });

  it('uses the minutes of the template column "Marke" when there is no make column', async () => {
    const job = await templateRows.dryRun([
      {
        external_id: 'OP-T',
        code: 'T-001',
        description: 'Template operation',
        standard_aw: '1,00',
        hourly_rate: '100,00',
        fitment_make: 'Example Make',
        fitment_model: 'Model A',
      },
    ]);
    await templateRows.applyJob(job.id);
    const [mapping] = await templateRows.mappings();

    const vehicleId = await createVehicle('Model A');
    expect(await orderLine(mapping.entity_id, vehicleId)).toEqual({
      quantity: 1,
      standardAw: 12,
    });
  });

  it('warns about unlikely times without blocking the rows', async () => {
    const job = await operations.dryRun([
      {
        external_id: 'OP-LOW',
        make: 'Example Make',
        code: 'LOW',
        description: 'Too short',
        standard_aw: '0,01',
        hourly_rate: '100,00',
      },
      {
        external_id: 'OP-HIGH',
        make: 'Example Make',
        code: 'HIGH',
        description: 'Too long',
        standard_aw: '120,00',
        hourly_rate: '100,00',
      },
    ]);
    expect(job.totals).toMatchObject({ create: 2, error: 0 });
    for (const row of await operations.rowsOf(job.id)) {
      expect(row.warnings).toEqual([
        expect.objectContaining({ code: 'LABOR_TIME_UNLIKELY' }),
      ]);
    }
  });

  const operationRow = (hours: string) => ({
    external_id: 'OP-2',
    make: 'Other Make',
    code: '002',
    description: 'Synthetic operation',
    standard_aw: hours,
    hourly_rate: '100,00',
  });

  it('converts a make without its own minutes per AW with the tenant value', async () => {
    const job = await operations.dryRun([operationRow('1,00')]);
    expect((await operations.rowsOf(job.id))[0].normalized).toMatchObject({
      standard_hours: 1,
      standard_aw: 10,
    });
  });

  it('skips an unchanged re-import of the same hours', async () => {
    const rows = [operationRow('1,50')];
    await operations.applyJob((await operations.dryRun(rows)).id);
    const replay = await operations.dryRun(rows, { update_existing: true });
    expect(replay.totals).toMatchObject({ create: 0, update: 0, skip: 1 });
  });

  it('rejects a time that is not a number as a row error', async () => {
    const job = await operations.dryRun([operationRow('one hour')]);
    expect(job.totals).toMatchObject({ create: 0, error: 1 });
    expect((await operations.rowsOf(job.id))[0].errors).toEqual([
      expect.objectContaining({ code: 'IMPORT_INVALID_STANDARD_AW' }),
    ]);
  });
});
