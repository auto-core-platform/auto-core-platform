import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const CATALOGUE_SIZE = 5000;

type Hit = { code: string };

describe('Labor operation search (AUT-3452, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let token: string;
  let orderId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    const base = app.get<PrismaService>(PrismaService);
    tenant = await createTestTenant(base);
    prisma = createTenantAwarePrisma(base, tenant.tenantId);
    token = createTestAuthToken(app.get(AuthService), tenant);

    const { tenantId } = tenant;
    const site = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Audi',
        model: 'A4',
        year: 2019,
        vin: 'WAUZZZ8K9KA345200',
      },
    });
    const customer = await prisma.customer.create({
      data: { tenant_id: tenantId, first_name: 'Test', last_name: 'Kunde' },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: site.id,
        order_number: 'WO-AUT-3452',
        vehicle_id: vehicle.id,
        customer_id: customer.id,
      },
    });
    orderId = order.id;

    await prisma.laborOperation.createMany({
      data: [
        {
          tenant_id: tenantId,
          code: 'BR-900',
          description: 'Bremsbeläge vorne erneuern',
          standard_aw: 10,
          hourly_rate: 100,
        },
        ...Array.from({ length: CATALOGUE_SIZE - 1 }, (_, i) => ({
          tenant_id: tenantId,
          code: `XX-${String(i).padStart(5, '0')}`,
          description: `Stoßdämpfer hinten prüfen und erneuern ${i}`,
          standard_aw: 5,
          hourly_rate: 100,
        })),
      ],
    });
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  const get = (path: string, query: Record<string, string>) =>
    request(app.getHttpServer())
      .get(path)
      .query(query)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

  const searches: Array<[string, (q: string) => Promise<Hit[]>]> = [
    [
      'settings list',
      async (q) =>
        (await get('/api/labor/operations', { search: q })).body.data,
    ],
    [
      'order line search',
      async (q) =>
        (await get('/api/catalog/search', { q, workshopOrderId: orderId })).body
          .labor,
    ],
    [
      'order labor search',
      async (q) =>
        (await get('/api/labor/search', { q, workshopOrderId: orderId })).body
          .data,
    ],
  ];

  describe.each(searches)('%s', (_name, search) => {
    it.each([
      'BR-900',
      'bremsbeläge vorne',
      'vorne bremsbeläge',
      'Bremsbelaege',
      'br900',
      'Bremsbelag',
    ])('finds BR-900 for "%s"', async (query) => {
      const hits = await search(query);

      expect(hits[0]?.code).toBe('BR-900');
    });

    it('answers within 300 ms over 5000 operations', async () => {
      // Best of three: one slow run on a busy machine says nothing about the search.
      const durations: number[] = [];
      for (let run = 0; run < 3; run++) {
        const started = performance.now();
        await search('vorne bremsbeläge');
        durations.push(performance.now() - started);
      }

      expect(Math.min(...durations)).toBeLessThan(300);
    });

    it('returns nothing for a term no operation has', async () => {
      await expect(search('getriebe')).resolves.toEqual([]);
    });
  });
});
