import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { Prisma } from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** AUT-2801: the history search finds customer, vehicle and appointment proposals against the real database. */
describe('Agent proposal history search (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let authService: AuthService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let otherTenant: Awaited<ReturnType<typeof createTestTenant>>;
  let bearer: string;
  let ids: Record<string, string>;

  async function seed(
    tenantId: string,
    actionType: string,
    payload: Prisma.InputJsonObject,
  ) {
    const created = await createTenantAwarePrisma(
      basePrisma,
      tenantId,
    ).agentProposal.create({
      data: {
        tenant_id: tenantId,
        trace_id: randomUUID(),
        action_type: actionType,
        payload_json: payload,
        tier: 'PROPOSE',
        status: 'EXECUTED',
      },
    });
    return created.id;
  }

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    authService = app.get(AuthService);
    tenant = await createTestTenant(basePrisma, 'agent-proposal-search');
    otherTenant = await createTestTenant(basePrisma, 'agent-proposal-search-b');
    const prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    const owner = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Karl',
        last_name: 'Bestand',
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: owner.id,
        make: 'Skoda',
        model: 'Octavia',
        year: 2020,
        plate: 'W 11111 B',
        plate_normalized: 'W11111B',
      },
    });
    // More than 50 customers of one name; only the last one has a proposal.
    await prisma.customer.createMany({
      data: Array.from({ length: 60 }, (_, index) => ({
        tenant_id: tenant.tenantId,
        first_name: `Nr${index}`,
        last_name: 'Huber',
      })),
    });
    const huber = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Hanna',
        last_name: 'Huber',
      },
    });
    ids = {
      commonName: await seed(tenant.tenantId, 'customer.update', {
        action: 'customer.update',
        customer_id: huber.id,
        changes: { phone: '+43 1 999' },
      }),
      registration: await seed(tenant.tenantId, 'registration_intake.apply', {
        intake_id: randomUUID(),
        vin: 'WVWZZZ1KZAW000001',
        plate: 'L 777 RI',
        holder: { first_name: 'Rosa', last_name: 'Zulassung' },
      }),
      customerCreate: await seed(tenant.tenantId, 'customer.create', {
        action: 'customer.create',
        fields: { first_name: 'Greta', last_name: 'Grabner' },
      }),
      vehicleCreate: await seed(tenant.tenantId, 'vehicle.create', {
        action: 'vehicle.create',
        fields: {
          make: 'Skoda',
          model: 'Kodiaq',
          plate: 'W 24225 A',
          vin: 'TMBJC7NS5N8224225',
        },
      }),
      appointment: await seed(tenant.tenantId, 'workshop.public_appointment', {
        customer: { name: 'Tina Termin', email: 'tina@example.com' },
        vehicle: { plate: 'G-555 XY' },
      }),
      customerUpdate: await seed(tenant.tenantId, 'customer.update', {
        action: 'customer.update',
        customer_id: owner.id,
        changes: { phone: '+43 1 234' },
      }),
      vehicleUpdate: await seed(tenant.tenantId, 'vehicle.update', {
        action: 'vehicle.update',
        vehicle_id: vehicle.id,
        changes: { mileage_km: 1000 },
      }),
    };
    await seed(otherTenant.tenantId, 'customer.create', {
      action: 'customer.create',
      fields: { first_name: 'Greta', last_name: 'Grabner' },
    });
    bearer = await createMemberBearer(basePrisma, authService, tenant, 'ADMIN');
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    await cleanupTestTenantGraph(basePrisma, otherTenant.tenantId);
    await teardownTestApp(app);
  });

  async function search(q: string): Promise<string[]> {
    const response = await request(app.getHttpServer())
      .get('/api/agent-proposals')
      .query({ q })
      .set('Authorization', bearer)
      .expect(200);
    return (response.body.data as Array<{ id: string }>)
      .map((row) => row.id)
      .sort();
  }

  const expected = (...keys: string[]) => keys.map((key) => ids[key]).sort();

  it('finds a new customer by name, only in the own tenant', async () => {
    expect(await search('grabner')).toEqual(expected('customerCreate'));
    expect(await search('Grabner Greta')).toEqual(expected('customerCreate'));
  });

  it.each(['W 24225 A', 'W24225A', 'w-24225-a', 'TMBJC7NS5N8224225'])(
    'finds a new vehicle by %s',
    async (q) => {
      expect(await search(q)).toEqual(expected('vehicleCreate'));
    },
  );

  it('finds an appointment by customer name and plate', async () => {
    expect(await search('Termin')).toEqual(expected('appointment'));
    expect(await search('G555XY')).toEqual(expected('appointment'));
  });

  it('finds change proposals through the affected customer and vehicle', async () => {
    expect(await search('Bestand')).toEqual(
      expected('customerUpdate', 'vehicleUpdate'),
    );
    expect(await search('W-11111-B')).toEqual(expected('vehicleUpdate'));
  });

  it('finds the one proposal among many customers of the same name', async () => {
    expect(await search('Huber')).toEqual(expected('commonName'));
  });

  it.each(['Zulassung', 'L777RI', 'WVWZZZ1KZAW000001'])(
    'finds a new registration-document customer and vehicle by %s',
    async (q) => {
      expect(await search(q)).toEqual(expected('registration'));
    },
  );

  it('returns nothing for a text that no record carries', async () => {
    expect(await search('gibtesnicht')).toEqual([]);
  });
});
