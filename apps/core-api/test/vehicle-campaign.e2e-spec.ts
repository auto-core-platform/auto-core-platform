import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { bootstrapE2eApp, createE2eTenant } from './helpers/e2e-suite.js';
import { cleanupTestTenantGraph } from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Manual recalls and campaigns (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenantA: Awaited<ReturnType<typeof createE2eTenant>>;
  let tenantB: Awaited<ReturnType<typeof createE2eTenant>>;
  let seq = 0;

  beforeAll(async () => {
    ({ app, basePrisma } = await bootstrapE2eApp());
    tenantA = await createE2eTenant(app, basePrisma, 'aut3665-campaign-a');
    tenantB = await createE2eTenant(app, basePrisma, 'aut3665-campaign-b');
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenantA.tenantId);
    await cleanupTestTenantGraph(basePrisma, tenantB.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  async function newVehicle() {
    seq += 1;
    return tenantA.prisma.vehicle.create({
      data: {
        tenant_id: tenantA.tenantId,
        make: 'Synthetic',
        model: 'Car',
        year: 2020,
        vin: `AUT3665${String(seq).padStart(10, '0')}`,
      },
    });
  }

  /** A year after the vehicle record, so the day follows the test clock. */
  const dueYear = (vehicle: { createdAt: Date }) =>
    vehicle.createdAt.getUTCFullYear() + 1;

  const create = (
    tenant: typeof tenantA,
    vehicleId: string,
    body: Record<string, unknown>,
  ) =>
    request(app.getHttpServer())
      .post(`/api/vehicles/${vehicleId}/campaigns`)
      .set('Authorization', `Bearer ${tenant.authToken}`)
      .send({
        type: 'RECALL',
        external_ref: 'SYN_R1',
        title: 'Synthetic recall',
        ...body,
      });

  it('creates a recall with its due date, lists it as open action and audits it', async () => {
    const vehicle = await newVehicle();
    const due = `${dueYear(vehicle)}-03-31`;
    const res = await create(tenantA, vehicle.id, {
      external_ref: '  SYN-OPEN  ',
      due_date: due,
    }).expect(201);
    expect(res.body).toMatchObject({
      type: 'RECALL',
      external_ref: 'SYN-OPEN',
      due_date: due,
      source: 'MANUAL',
      status: 'OPEN',
    });

    const open = await request(app.getHttpServer())
      .get('/api/vehicle-notices/open?action_ref=SYN-OPEN')
      .set('Authorization', `Bearer ${tenantA.authToken}`)
      .expect(200);
    expect(open.body.total).toBe(1);

    const audit = await tenantA.prisma.auditLog.findMany({
      where: {
        tenant_id: tenantA.tenantId,
        entity_type: 'VehicleNotice',
        entity_id: res.body.id,
      },
    });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: 'CREATE',
      after: { external_ref: 'SYN-OPEN', due_date: due },
    });
  });

  it('refuses the same code twice on one vehicle, whatever type or case', async () => {
    const vehicle = await newVehicle();
    const other = await newVehicle();
    await create(tenantA, vehicle.id, {}).expect(201);

    for (const body of [{}, { type: 'CAMPAIGN' }, { external_ref: 'syn_r1' }]) {
      const res = await create(tenantA, vehicle.id, body).expect(409);
      expect(res.body.code).toBe('VEHICLE_NOTICE_CAMPAIGN_DUPLICATE');
    }
    // `_` is a literal, not a wildcard, and another vehicle may carry the same code.
    const campaign = await create(tenantA, vehicle.id, {
      type: 'CAMPAIGN',
      external_ref: 'SYNXR1',
    }).expect(201);
    expect(campaign.body.type).toBe('CAMPAIGN');
    await create(tenantA, other.id, {}).expect(201);
  });

  it('keeps one of two parallel creations', async () => {
    const vehicle = await newVehicle();
    const results = await Promise.all([
      create(tenantA, vehicle.id, {}),
      create(tenantA, vehicle.id, { type: 'CAMPAIGN' }),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
  });

  it('rejects a missing code, an unknown type and an impossible date', async () => {
    const vehicle = await newVehicle();
    for (const body of [
      { external_ref: '   ' },
      { type: 'WARNING' },
      { due_date: `${dueYear(vehicle)}-02-30` },
    ]) {
      await create(tenantA, vehicle.id, body).expect(400);
    }
  });

  it('does not reach a vehicle of another tenant', async () => {
    const vehicle = await newVehicle();
    await create(tenantB, vehicle.id, {}).expect(404);
  });
});
