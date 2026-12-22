import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** AUT-3634: two people editing one vehicle must not undo each other. */
describe('Vehicle concurrent edit (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let authToken: string;
  let otherToken: string;

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'vehicle-conflict');
    const other = await createTestTenant(basePrisma, 'vehicle-conflict-other');
    tenantId = tenant.tenantId;
    otherTenantId = other.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authToken = createTestAuthToken(app.get(AuthService), tenant);
    otherToken = createTestAuthToken(app.get(AuthService), other);
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await cleanupTestTenantGraph(basePrisma, otherTenantId);
    await teardownTestApp(app);
  });

  const patch = (id: string, body: object, token = authToken) =>
    request(app.getHttpServer())
      .patch(`/api/vehicles/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const customer = (last_name: string) =>
    prisma.customer.create({
      data: {
        tenant_id: tenantId,
        type: 'PRIVATE',
        first_name: 'Max',
        last_name,
      },
    });

  const vehicle = () =>
    prisma.vehicle.create({
      data: { tenant_id: tenantId, make: 'VW', model: 'Zweier', year: 2019 },
    });

  /** Derived from the record itself: a first registration that is never in the future. */
  const registrationDay = (created: { createdAt: Date }) =>
    created.createdAt.toISOString().slice(0, 10);

  const stored = (id: string) =>
    prisma.vehicle.findFirstOrThrow({ where: { id, tenant_id: tenantId } });

  it('keeps the owner and fields of a colleague when only the engine code is saved', async () => {
    const first = await customer('Mustermann');
    const second = await customer('Sorglos');
    const created = await vehicle();
    const { id } = created;
    const registeredOn = registrationDay(created);
    await patch(id, { customer_id: first.id }).expect(200);
    await patch(id, {
      customer_id: second.id,
      model: 'Dreier',
      emission_class: 'EURO6',
      first_registration_date: registeredOn,
    }).expect(200);

    await patch(id, {
      engine_code: 'CUUB',
      expected_values: { engine_code: null },
    }).expect(200);

    expect(await stored(id)).toMatchObject({
      engine_code: 'CUUB',
      customer_id: second.id,
      model: 'Dreier',
      emission_class: 'EURO6',
      first_registration_date: new Date(`${registeredOn}T00:00:00.000Z`),
    });
  });

  it('refuses a field someone else changed with VEHICLE_FIELD_CONFLICT and writes nothing', async () => {
    const { id } = await vehicle();
    await patch(id, { model: 'Dreier' }).expect(200);

    const res = await patch(id, {
      model: 'Vierer',
      engine_code: 'CUUB',
      expected_values: { model: 'Zweier', engine_code: null },
    }).expect(409);

    expect(res.body.code).toBe('VEHICLE_FIELD_CONFLICT');
    expect(await stored(id)).toMatchObject({
      model: 'Dreier',
      engine_code: null,
    });
  });

  it('accepts a save when the other person entered the same value', async () => {
    const created = await vehicle();
    const { id } = created;
    const registeredOn = registrationDay(created);
    await patch(id, { first_registration_date: registeredOn }).expect(200);

    await patch(id, {
      first_registration_date: registeredOn,
      expected_values: { first_registration_date: null },
    }).expect(200);
  });

  it('saves the annual flag with its seen value and refuses a stale one', async () => {
    const { id } = await vehicle();

    await patch(id, {
      pickerl_annual: true,
      expected_values: { pickerl_annual: false },
    }).expect(200);
    await patch(id, {
      pickerl_annual: true,
      expected_values: { pickerl_annual: false },
    }).expect(200);

    expect((await stored(id)).pickerl_annual).toBe(true);
  });

  it('refuses an owner pick for a vehicle that got another owner meanwhile', async () => {
    const theirs = await customer('Sorglos');
    const mine = await customer('Mustermann');
    const { id } = await vehicle();
    await patch(id, { customer_id: theirs.id }).expect(200);

    const res = await patch(id, {
      customer_id: mine.id,
      expected_values: { customer_id: null },
    }).expect(409);

    expect(res.body.code).toBe('VEHICLE_FIELD_CONFLICT');
    expect((await stored(id)).customer_id).toBe(theirs.id);
  });

  it('stays inside the tenant', async () => {
    const { id } = await vehicle();

    await patch(
      id,
      { model: 'Fremd', expected_values: { model: 'Zweier' } },
      otherToken,
    ).expect(404);

    expect((await stored(id)).model).toBe('Zweier');
  });
});
