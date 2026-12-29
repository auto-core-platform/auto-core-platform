import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { bootstrapE2eApp, createE2eTenant } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type Tenant = Awaited<ReturnType<typeof createE2eTenant>>;

/** AUT-4024: the order list search forgives spelling, combines words and reads the order's content. */
describe('Workshop order list search (AUT-4024) (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let own: Tenant;
  let foreign: Tenant;
  let siteId: string;
  let otherSiteId: string;

  async function createOrder(
    tenant: Tenant,
    site: string,
    spec: {
      number: string;
      firstName: string;
      lastName: string;
      make: string;
      model: string;
      plate?: string;
      reportedIssue?: string;
      taskTitle?: string;
      mechanic?: string;
      taskMechanic?: string;
    },
  ) {
    const { prisma, tenantId } = tenant;
    const employee = async (name: string) =>
      (
        await prisma.employee.create({
          data: { tenant_id: tenantId, name, role: 'MECHANIC' },
        })
      ).id;
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: spec.firstName,
        last_name: spec.lastName,
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customer.id,
        make: spec.make,
        model: spec.model,
        year: 2020,
        vin: `VIN-4024-${randomUUID()}`,
        ...(spec.plate
          ? {
              plate: spec.plate,
              plate_normalized: spec.plate.replace(/-/g, ''),
            }
          : {}),
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: site,
        order_number: spec.number,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        reported_issue: spec.reportedIssue,
        mechanic_id: spec.mechanic ? await employee(spec.mechanic) : null,
      },
    });
    if (spec.taskTitle) {
      await prisma.workshopTask.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: order.id,
          title: spec.taskTitle,
          mechanic_id: spec.taskMechanic
            ? await employee(spec.taskMechanic)
            : null,
        },
      });
    }
  }

  beforeAll(async () => {
    ({ app, basePrisma } = await bootstrapE2eApp());
    own = await createE2eTenant(app, basePrisma, 'aut4024-own');
    foreign = await createE2eTenant(app, basePrisma, 'aut4024-foreign');
    siteId = await resolveTestMainSiteId(basePrisma, own.tenantId);
    const legalEntity = await own.prisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: own.tenantId },
      select: { id: true },
    });
    otherSiteId = (
      await own.prisma.site.create({
        data: {
          tenant_id: own.tenantId,
          legal_entity_id: legalEntity.id,
          code: 'B4024',
          name: 'Filiale 4024',
          is_active: true,
        },
      })
    ).id;

    await createOrder(own, siteId, {
      number: 'WO-2026-0072',
      firstName: 'Franz',
      lastName: 'Wagner',
      make: 'Audi',
      model: 'A4',
      plate: 'W-4024AA',
      reportedIssue: 'Bremsen quietschen',
      mechanic: 'Kurt Hofmann',
    });
    await createOrder(own, siteId, {
      number: 'WO-2026-0073',
      firstName: 'Eva',
      lastName: 'Bauer',
      make: 'Opel',
      model: 'Astra',
      taskTitle: 'Zahnriemen tauschen',
      taskMechanic: 'Ivan Petrovic',
    });
    await createOrder(own, siteId, {
      number: 'WO-2026-0074',
      firstName: 'Josef',
      lastName: 'Leitner',
      make: 'Škoda',
      model: 'Octavia',
      reportedIssue: 'Klimaservice mit 50% Rabatt, Code A_1',
    });
    await createOrder(own, siteId, {
      number: 'WO-2026-0075',
      firstName: 'Anna',
      lastName: 'Müller',
      make: 'VW',
      model: 'Golf',
    });
    // Same words in another site and another tenant must never show up.
    for (const [tenant, site, number] of [
      [own, otherSiteId, 'WO-2026-0090'],
      [
        foreign,
        await resolveTestMainSiteId(basePrisma, foreign.tenantId),
        'WO-2026-0072',
      ],
    ] as const) {
      await createOrder(tenant, site, {
        number,
        firstName: 'Franz',
        lastName: 'Wagner',
        make: 'Audi',
        model: 'A6',
        reportedIssue: 'Bremsen',
      });
    }
  });

  afterAll(async () => {
    for (const tenant of [own, foreign]) {
      await tenant.prisma.workshopTask.deleteMany();
      await tenant.prisma.workshopOrder.deleteMany();
      await tenant.prisma.vehicle.deleteMany();
      await tenant.prisma.customer.deleteMany();
      await tenant.prisma.employee.deleteMany();
      await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  const get = (path: string, query: Record<string, string>) =>
    request(app.getHttpServer())
      .get(path)
      .query(query)
      .set('Authorization', `Bearer ${own.authToken}`);

  async function search(term: string): Promise<string[]> {
    const res = await get('/api/workshop/orders', { search: term }).expect(200);
    return (res.body.data as Array<{ order_number: string }>)
      .map((row) => row.order_number)
      .sort();
  }

  it.each([
    ['Baur', 'WO-2026-0073'],
    ['Mueller', 'WO-2026-0075'],
    ['Müller', 'WO-2026-0075'],
    ['Wagner Audi', 'WO-2026-0072'],
    ['audi WAGNER', 'WO-2026-0072'],
    ['Bauer Astra', 'WO-2026-0073'],
    ['Wagner W-4024AA', 'WO-2026-0072'],
    ['Wagner w 4024 aa', 'WO-2026-0072'],
    ['Skoda Leitner', 'WO-2026-0074'],
    ['wo20260072', 'WO-2026-0072'],
    ['wo 2026 0072', 'WO-2026-0072'],
    ['20260072', 'WO-2026-0072'],
    ['Bremsen', 'WO-2026-0072'],
    ['Zahnriemen', 'WO-2026-0073'],
    ['Hofmann', 'WO-2026-0072'],
    ['Petrovic', 'WO-2026-0073'],
    ['Wagner Bremsen Hofmann', 'WO-2026-0072'],
  ])('finds "%s" as %s only, in this site and tenant', async (term, number) => {
    expect(await search(term)).toEqual([number]);
  });

  it('returns nothing when one of the words matches no field', async () => {
    expect(await search('Wagner Astra')).toEqual([]);
  });

  it.each([
    ['%', ['WO-2026-0074']],
    ['_', ['WO-2026-0074']],
    ['50%', ['WO-2026-0074']],
    ['A_1', ['WO-2026-0074']],
    ['%%', []],
    ['W_gner', []],
  ])('reads "%s" as ordinary characters', async (term, numbers) => {
    expect(await search(term)).toEqual(numbers);
  });

  it.each(['/api/workshop/orders', '/api/workshop/orders/capped-count'])(
    'accepts 100 characters and rejects 101 on %s',
    async (path) => {
      const headers = path.endsWith('capped-count') ? await scopeHeaders() : {};
      await get(path, { search: 'a'.repeat(100) })
        .set(headers)
        .expect(200);
      await get(path, { search: 'a'.repeat(101) })
        .set(headers)
        .expect(400);
    },
  );

  it.each([
    ['Wagnr', 'Franz Wagner'],
    ['Leitnr', 'Josef Leitner'],
  ])('suggests a customer for the typo "%s"', async (term, title) => {
    expect(await search(term)).toEqual([]);
    const res = await get('/api/search', { q: term, types: 'customer' }).expect(
      200,
    );
    const titles = (
      res.body.groups as Array<{ results: Array<{ title: string }> }>
    ).flatMap((group) => group.results.map((hit) => hit.title));
    expect(titles).toContain(title);
  });

  it('finds "Bauer Astra" in Strg+K', async () => {
    const res = await get('/api/search', {
      q: 'Bauer Astra',
      types: 'workshop_order',
    }).expect(200);
    const titles = (
      res.body.groups as Array<{ results: Array<{ title: string }> }>
    ).flatMap((group) => group.results.map((hit) => hit.title));
    expect(titles).toEqual(['WO-2026-0073']);
  });

  async function scopeHeaders() {
    const res = await request(app.getHttpServer())
      .post('/api/auth/scope-context')
      .set('Authorization', `Bearer ${own.authToken}`);
    return { [SCOPE_CONTEXT_HEADER]: res.body.scopeContext as string };
  }
});
