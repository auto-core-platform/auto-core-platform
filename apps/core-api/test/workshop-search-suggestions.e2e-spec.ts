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
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const BULK_CUSTOMERS = 10_000;
const MAX_ANSWER_MS = 300;
const ORDER_NUMBER = 'WO-2026-0062';

type Hit = { id: string };
type Vehicle = Hit & {
  plate: string;
  active_order: { order_number: string } | null;
};
type Hits = { vehicles: Vehicle[]; customers: Hit[] };
type SearchData = Hits & { suggestions?: Hits };

/** AUT-3924: the intake search forgives typos, order numbers and "make model" input. */
describe('Workshop intake search suggestions (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let otherTenant: TestTenantResult;
  let token: string;
  let otherToken: string;
  let gruberId: string;
  let vehicleId: string;

  async function search(q: string, as: string = token): Promise<SearchData> {
    const res = await request(app.getHttpServer())
      .get('/api/workshop/search')
      .set('Authorization', `Bearer ${as}`)
      .query({ q });
    expect(res.status).toBe(200);
    return res.body.data as SearchData;
  }

  const ids = (hits: Hit[] = []) => hits.map((hit) => hit.id);

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'workshop-suggest');
    otherTenant = await createTestTenant(basePrisma, 'workshop-suggest-other');
    token = createTestAuthToken(app.get(AuthService), tenant);
    otherToken = createTestAuthToken(app.get(AuthService), otherTenant);
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    const siteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);

    const gruber = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Markus',
        last_name: 'Gruber',
      },
    });
    gruberId = gruber.id;
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: gruber.id,
        make: 'Škoda',
        model: 'Octavia',
        year: 2020,
        plate: 'W-123UA',
        plate_normalized: 'W123UA',
      },
    });
    vehicleId = vehicle.id;
    await prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        order_number: ORDER_NUMBER,
        customer_id: gruber.id,
        vehicle_id: vehicle.id,
        odometer: 1000,
        fuel_level: 50,
        status: 'SCHEDULED',
        scheduled_start_at: new Date(Date.now() + 86_400_000),
      },
    });
    await prisma.customer.createMany({
      data: Array.from({ length: BULK_CUSTOMERS }, (_, i) => ({
        tenant_id: tenant.tenantId,
        first_name: 'Anna',
        last_name: `Kunde${i}`,
      })),
    });
  }, 300_000);

  afterAll(async () => {
    // Raw and first: one audited delete of 10,000 rows outlives its transaction.
    await basePrisma.$executeRaw`DELETE FROM workshop_orders WHERE tenant_id = ${tenant.tenantId}`;
    await basePrisma.$executeRaw`DELETE FROM vehicles WHERE tenant_id = ${tenant.tenantId}`;
    await basePrisma.$executeRaw`DELETE FROM customers WHERE tenant_id = ${tenant.tenantId}`;
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    await cleanupTestTenantGraph(basePrisma, otherTenant.tenantId);
    await teardownTestApp(app, basePrisma);
  }, 300_000);

  it('suggests Gruber for "Grubr" without listing Gruber as a hit', async () => {
    const data = await search('Grubr');
    expect(data.customers).toEqual([]);
    expect(data.vehicles).toEqual([]);
    expect(ids(data.suggestions?.customers)).toContain(gruberId);
    const { customers, vehicles } = data.suggestions!;
    expect(customers.length + vehicles.length).toBeLessThanOrEqual(5);
  });

  it('suggests the plate W-123UA for "W123UB"', async () => {
    const data = await search('W123UB');
    expect(data.vehicles).toEqual([]);
    expect(ids(data.suggestions?.vehicles)).toEqual([vehicleId]);
    expect(data.suggestions?.vehicles[0].active_order?.order_number).toBe(
      ORDER_NUMBER,
    );
  });

  it.each([ORDER_NUMBER, '0062', 'WO 62'])(
    'finds the appointment by "%s"',
    async (term) => {
      const data = await search(term);
      expect(ids(data.vehicles)).toContain(vehicleId);
      expect(
        data.vehicles.find((hit) => hit.id === vehicleId)?.active_order
          ?.order_number,
      ).toBe(ORDER_NUMBER);
      expect(data.suggestions).toBeUndefined();
    },
  );

  it.each(['Skoda Octavia', 'Škoda Octavia', 'skoda'])(
    'finds the vehicle by make and model "%s"',
    async (term) => {
      expect(ids((await search(term)).vehicles)).toContain(vehicleId);
    },
  );

  it('suggests nothing for a term that resembles nothing', async () => {
    const data = await search('Zzqxv');
    expect(data.vehicles).toEqual([]);
    expect(data.suggestions).toBeUndefined();
  });

  it('keeps another tenant from finding or being suggested any of it', async () => {
    for (const term of ['Grubr', 'W123UB', ORDER_NUMBER, 'Skoda Octavia']) {
      const data = await search(term, otherToken);
      expect(data.vehicles).toEqual([]);
      expect(data.customers).toEqual([]);
      expect(data.suggestions).toBeUndefined();
    }
  });

  it.each(['Grubr', 'W123UB', ORDER_NUMBER, 'Skoda Octavia'])(
    `answers "%s" within ${MAX_ANSWER_MS} ms among ${BULK_CUSTOMERS} customers`,
    async (term) => {
      const durations: number[] = [];
      for (let run = 0; run < 3; run += 1) {
        const started = performance.now();
        await search(term);
        durations.push(performance.now() - started);
      }
      expect(Math.min(...durations)).toBeLessThan(MAX_ANSWER_MS);
    },
  );
});
