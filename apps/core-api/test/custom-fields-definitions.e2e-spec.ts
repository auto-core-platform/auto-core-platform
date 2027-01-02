import { INestApplication } from '@nestjs/common';
import { CustomFieldEntity, CustomFieldType } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { CUSTOM_FIELD_CONVERSION_BATCH_SIZE } from '../src/custom-fields/custom-fields.constants.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

async function addTenant(
  app: INestApplication,
  basePrisma: PrismaService,
  prefix: string,
) {
  const testTenant = await createTestTenant(basePrisma, prefix);
  return {
    testTenant,
    tenantId: testTenant.tenantId,
    prisma: createTenantAwarePrisma(basePrisma, testTenant.tenantId),
    authToken: createTestAuthToken(app.get(AuthService), testTenant),
  };
}

type Tenant = Awaited<ReturnType<typeof addTenant>>;

describe('Custom field definitions for workshop orders, print option and version (AUT-4281, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenant: Tenant;
  let other: Tenant;

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    tenant = await addTenant(app, basePrisma, 'aut4281');
    other = await addTenant(app, basePrisma, 'aut4281-other');
  });

  afterAll(async () => {
    if (!app) return;
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    await cleanupTestTenantGraph(basePrisma, other.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  const bearer = (of: Tenant) => ({ Authorization: `Bearer ${of.authToken}` });
  const create = (body: object, of: Tenant = tenant) =>
    request(app.getHttpServer())
      .post('/api/custom-fields/definitions')
      .set(bearer(of))
      .send({ type: 'TEXT', purpose: 'Flottenabrechnung', ...body });
  const patch = (id: string, body: object, of: Tenant = tenant) =>
    request(app.getHttpServer())
      .patch(`/api/custom-fields/definitions/${id}`)
      .set(bearer(of))
      .send(body);
  const usage = (id: string, of: Tenant) =>
    request(app.getHttpServer())
      .get(`/api/custom-fields/definitions/${id}/usage`)
      .set(bearer(of));
  const stored = (id: string) =>
    tenant.prisma.customFieldDefinition.findFirstOrThrow({ where: { id } });

  const addVehicle = (custom_fields: Record<string, string>) =>
    tenant.prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'VW',
        model: 'Golf',
        year: 2023,
        custom_fields,
      },
    });
  const vehicleValues = async (id: string) =>
    (await tenant.prisma.vehicle.findFirstOrThrow({ where: { id } }))
      .custom_fields;

  it('CF01 WHEN two tenants use the same key THEN each sees only its own definition and values and a foreign ID is not found', async () => {
    const body = {
      entity: 'WORKSHOP_ORDER',
      key: 'fleet_ref',
      label: 'Flotte',
    };
    const mine = await create(body).expect(201);
    const theirs = await create(body, other).expect(201);
    const vehicle = await addVehicle({});
    await tenant.prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        order_number: 'AUT4281-CF01',
        vehicle_id: vehicle.id,
        custom_fields: { fleet_ref: 'A-1' },
      },
    });

    const { body: listed } = await request(app.getHttpServer())
      .get('/api/custom-fields/definitions?entity=WORKSHOP_ORDER')
      .set(bearer(other))
      .expect(200);
    expect(listed.map((d: { id: string }) => d.id)).toEqual([theirs.body.id]);
    await usage(mine.body.id, tenant)
      .expect(200)
      .expect({ total: 1, values: [] });
    await usage(theirs.body.id, other)
      .expect(200)
      .expect({ total: 0, values: [] });
    await usage(mine.body.id, other).expect(404);
    await patch(mine.body.id, { version: 1, label: 'Fremd' }, other).expect(
      404,
    );
    expect((await stored(mine.body.id)).label).toBe('Flotte');
  });

  it('CF03 WHEN a user without admin rights changes a definition THEN access is denied and nothing changes', async () => {
    const { body } = await create({
      entity: 'WORKSHOP_ORDER',
      label: 'Buchungskreis',
    }).expect(201);
    for (const role of ['SALES', 'TECH'] as const) {
      const authorization = await createMemberBearer(
        basePrisma,
        app.get(AuthService),
        tenant.testTenant,
        role,
      );
      await request(app.getHttpServer())
        .patch(`/api/custom-fields/definitions/${body.id}`)
        .set('Authorization', authorization)
        .send({ version: 1, label: 'Neu', print_on_invoice: true })
        .expect(403);
    }
    expect(await stored(body.id)).toMatchObject({
      label: 'Buchungskreis',
      print_on_invoice: false,
      version: 1,
    });
  });

  it('CF10 WHEN a change of type or key is attempted, or an archived key is created again THEN it is rejected', async () => {
    const { body } = await create({
      entity: 'WORKSHOP_ORDER',
      key: 'lane_ref',
      label: 'Spur',
    }).expect(201);

    await patch(body.id, { version: 1, type: 'NUMBER' }).expect(400);
    await patch(body.id, { version: 1, key: 'other_key' }).expect(400);
    await patch(body.id, { version: 1, archived: true }).expect(200);
    const again = await create({
      entity: 'WORKSHOP_ORDER',
      key: 'lane_ref',
      label: 'Spur neu',
    }).expect(409);

    expect(again.body.code).toBe('CUSTOM_FIELD_KEY_CONFLICT');
    expect(await stored(body.id)).toMatchObject({
      key: 'lane_ref',
      type: CustomFieldType.TEXT,
      version: 2,
    });
  });

  it('CF21 WHEN two administrators change the same definition from the same version THEN one succeeds and the other gets 409 and changes nothing', async () => {
    const { body } = await create({
      entity: 'CUSTOMER',
      label: 'Kartentyp',
      type: 'SELECT',
      options: ['Gold'],
    }).expect(201);

    const responses = await Promise.all([
      patch(body.id, { version: 1, options: ['Gold', 'Silber'] }),
      patch(body.id, { version: 1, label: 'Kartenart', options: ['Gold'] }),
    ]);

    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    const winner = responses.find((r) => r.status === 200)!.body;
    const loser = responses.find((r) => r.status === 409)!.body;
    expect(loser.code).toBe('CUSTOM_FIELD_VERSION_CONFLICT');
    expect(await stored(body.id)).toMatchObject({
      label: winner.label,
      options: winner.options,
      version: 2,
    });
    // The later save of a dialog opened before the change is refused as well (AUT-3532).
    await patch(body.id, { version: 1, label: 'Spät' }).expect(409);
  });

  it('CF37 WHEN a field with a reserved key is created THEN it is rejected', async () => {
    const response = await create({
      entity: 'WORKSHOP_ORDER',
      key: 'mail_stop',
      label: 'Werbesperre',
    }).expect(422);

    expect(response.body.code).toBe('CUSTOM_FIELD_KEY_RESERVED');
    expect(
      await tenant.prisma.customFieldDefinition.count({
        where: { tenant_id: tenant.tenantId, key: 'mail_stop' },
      }),
    ).toBe(0);
  });

  it('CF40 WHEN a select option of a workshop order field is replaced on more than 500 orders THEN all orders are converted without a conflict and no vehicle changes', async () => {
    const { body } = await create({
      entity: 'WORKSHOP_ORDER',
      key: 'tarif',
      label: 'Tarif',
      type: 'SELECT',
      options: ['Alt', 'Neu'],
    }).expect(201);
    await create({
      entity: 'VEHICLE',
      key: 'tarif',
      label: 'Tarif',
      type: 'SELECT',
      options: ['Alt', 'Neu'],
    }).expect(201);
    const vehicle = await addVehicle({ tarif: 'Alt' });
    const total = CUSTOM_FIELD_CONVERSION_BATCH_SIZE + 2;
    await tenant.prisma.workshopOrder.createMany({
      data: Array.from({ length: total }, (_, index) => ({
        tenant_id: tenant.tenantId,
        order_number: `AUT4281-CF40-${index}`,
        vehicle_id: vehicle.id,
        custom_fields: { tarif: 'Alt' },
      })),
    });
    const change = {
      options: ['Neu'],
      option_replacements: [{ from: 'Alt', to: 'Neu' }],
    };

    const first = await patch(body.id, { ...change, version: 1 }).expect(200);
    expect(first.body.options).toEqual(['Neu', 'Alt']);
    const second = await patch(body.id, {
      ...change,
      version: first.body.version,
    }).expect(200);

    expect(second.body).toMatchObject({ options: ['Neu'], version: 3 });
    await usage(body.id, tenant)
      .expect(200)
      .expect({ total, values: [{ value: 'Neu', count: total }] });
    expect(await vehicleValues(vehicle.id)).toEqual({ tarif: 'Alt' });
  });

  it('CF43 WHEN the print option is switched on for a vehicle field with stored values THEN without a choice nothing changes and the count is returned, and the values can be kept or cleared', async () => {
    const keep = await create({
      entity: 'VEHICLE',
      key: 'flotte_nr',
      label: 'Flottennummer',
    }).expect(201);
    const clear = await create({
      entity: 'VEHICLE',
      key: 'fahrer',
      label: 'Fahrer',
    }).expect(201);
    const one = await addVehicle({ flotte_nr: 'F-1', fahrer: 'Alt' });
    const two = await addVehicle({ flotte_nr: 'F-2' });
    const on = { version: 1, print_on_invoice: true };

    const asked = await patch(keep.body.id, on).expect(422);
    expect(asked.body).toMatchObject({
      code: 'CUSTOM_FIELD_PRINT_CHOICE_REQUIRED',
      params: { count: '2' },
    });
    expect(await stored(keep.body.id)).toMatchObject({
      print_on_invoice: false,
      version: 1,
    });

    await patch(keep.body.id, { ...on, print_existing_values: null }).expect(
      400,
    );
    await patch(keep.body.id, { version: 1, print_on_invoice: null }).expect(
      400,
    );
    expect(await vehicleValues(one.id)).toEqual({
      flotte_nr: 'F-1',
      fahrer: 'Alt',
    });

    await patch(keep.body.id, { ...on, print_existing_values: 'KEEP' }).expect(
      200,
    );
    await patch(clear.body.id, {
      ...on,
      print_existing_values: 'CLEAR',
    }).expect(200);

    expect(await vehicleValues(one.id)).toEqual({ flotte_nr: 'F-1' });
    expect(await vehicleValues(two.id)).toEqual({ flotte_nr: 'F-2' });
    const audits = await tenant.prisma.auditLog.findMany({
      where: { tenant_id: tenant.tenantId, entity_id: clear.body.id },
    });
    expect(JSON.stringify(audits)).toContain('cleared_vehicle_values');
    expect(JSON.stringify(audits)).not.toContain('Alt');
  });

  it('WHEN the print option meets stored text the PDF cannot render THEN the records are named and nothing changes', async () => {
    const { body } = await create({
      entity: 'VEHICLE',
      key: 'notiz_druck',
      label: 'Notiz',
    }).expect(201);
    const bad = await addVehicle({ notiz_druck: 'Reifen 🛞' });
    await addVehicle({ notiz_druck: 'Reifen' });

    const response = await patch(body.id, {
      version: 1,
      print_on_invoice: true,
      print_existing_values: 'KEEP',
    }).expect(422);

    expect(response.body).toMatchObject({
      code: 'CUSTOM_FIELD_PRINT_UNSUPPORTED_CHARACTERS',
      params: { count: '1', entity: 'VEHICLE' },
      printRecords: [{ id: bad.id }],
    });
    expect((await stored(body.id)).print_on_invoice).toBe(false);
  });

  it('WHEN English labels are saved and changed THEN they are stored and returned', async () => {
    const created = await create({
      entity: 'WORKSHOP_ORDER',
      label: 'Priorität',
      type: 'SELECT',
      options: ['Eilig', 'Normal'],
      label_en: 'Priority',
      option_labels_en: { Eilig: 'Urgent' },
    }).expect(201);
    expect(created.body).toMatchObject({
      label_en: 'Priority',
      option_labels_en: { Eilig: 'Urgent' },
    });

    await patch(created.body.id, {
      version: 1,
      label_en: '',
      option_labels_en: { Normal: 'Regular' },
    }).expect(200);

    expect(await stored(created.body.id)).toMatchObject({
      label_en: null,
      option_labels_en: { Normal: 'Regular' },
    });
  });

  it('WHEN two further fields are switched on at once with four printable THEN only one gets the fifth place', async () => {
    const ids: string[] = [];
    for (let index = 1; index <= 6; index += 1) {
      const { body } = await create(
        { entity: 'CUSTOMER', label: `Parallel ${index}` },
        other,
      ).expect(201);
      ids.push(body.id);
    }
    const on = { version: 1, print_on_invoice: true };
    for (const id of ids.slice(0, 4)) await patch(id, on, other).expect(200);

    const responses = await Promise.all([
      patch(ids[4], on, other),
      patch(ids[5], on, other),
    ]);

    expect(responses.map((r) => r.status).sort()).toEqual([200, 422]);
  });

  it('WHEN a sixth field of one entity is made printable THEN it is refused', async () => {
    const ids: string[] = [];
    for (let index = 1; index <= 6; index += 1) {
      const { body } = await create(
        { entity: CustomFieldEntity.WORKSHOP_ORDER, label: `Druck ${index}` },
        other,
      ).expect(201);
      ids.push(body.id);
    }
    const on = { version: 1, print_on_invoice: true };
    for (const id of ids.slice(0, 5)) await patch(id, on, other).expect(200);

    const refused = await patch(ids[5], on, other).expect(422);

    expect(refused.body).toMatchObject({
      code: 'CUSTOM_FIELD_PRINT_LIMIT_EXCEEDED',
      params: { max: '5' },
    });
  });
});
