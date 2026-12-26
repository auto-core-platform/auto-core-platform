import { INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import request from 'supertest';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { foldSearchText } from '../src/search/phonetic.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const AUDIT = 'Audit Bremsscheibe größer Öl';
const EXACT = 'Audit Grosser Halter';
const MIXED = 'Ästhetik Ø-Ring Cœur Straße ÉCROU Łożysko Audit';
const FILTER = 'Oil Filter Audit';
const BULK_ITEMS = 8000;

interface Hit {
  title: string;
  fuzzy?: boolean;
}

describe('Part search treats umlauts, transcriptions and ß/ss as equal (e2e, AUT-3131)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let token: string;
  let otherToken: string;
  let tenantId: string;
  let otherTenantId: string;
  const scopeContexts = new Map<string, string>();

  const seed = async (tenant: string, names: string[], prefix: string) => {
    await createTenantAwarePrisma(basePrisma, tenant).catalogItem.createMany({
      data: names.map((name, index) => ({
        tenant_id: tenant,
        sku: `${prefix}-${index}`,
        name,
        retail_price: new Prisma.Decimal(10),
      })),
    });
  };

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get<PrismaService>(PrismaService);
    const authService = app.get(AuthService);
    const tenant = await createTestTenant(basePrisma, 'fold-search-a');
    const other = await createTestTenant(basePrisma, 'fold-search-b');
    tenantId = tenant.tenantId;
    otherTenantId = other.tenantId;
    token = createTestAuthToken(authService, tenant);
    otherToken = createTestAuthToken(authService, other);
    for (const bearer of [token, otherToken]) {
      const handshake = await request(app.getHttpServer())
        .post('/api/auth/scope-context')
        .set('Authorization', `Bearer ${bearer}`)
        .expect(200);
      scopeContexts.set(bearer, handshake.body.scopeContext as string);
    }
    await seed(tenantId, [AUDIT, EXACT, MIXED, FILTER], 'AUD');
    await seed(otherTenantId, ['Fremd Bremsscheibe größer'], 'OTH');
  });

  afterAll(async () => {
    for (const id of [tenantId, otherTenantId]) {
      if (id) await cleanupTestTenantGraph(basePrisma, id);
    }
    await teardownTestApp(app, basePrisma);
  });

  const list = async (search: string, bearer = token) => {
    const res = await request(app.getHttpServer())
      .get('/api/inventory')
      .query({ search, pagination: 'cursor', limit: 50, sortField: 'name' })
      .set('Authorization', `Bearer ${bearer}`)
      .set(SCOPE_CONTEXT_HEADER, scopeContexts.get(bearer) ?? '')
      .expect(200);
    return (res.body.data as { name: string }[]).map((row) => row.name);
  };

  const palette = async (q: string, bearer = token) => {
    const res = await request(app.getHttpServer())
      .get('/api/search')
      .query({ q, types: 'part' })
      .set('Authorization', `Bearer ${bearer}`)
      .expect(200);
    return (res.body.groups as { results: Hit[] }[]).flatMap((g) => g.results);
  };

  it('stores the folded name exactly as foldSearchText() folds the search word', async () => {
    const rows = await basePrisma.$queryRaw<
      { name: string; search_key: string }[]
    >(
      Prisma.sql`SELECT "name", "search_key" FROM "catalog_items" WHERE "tenant_id" = ${tenantId}`,
    );
    expect(rows).toHaveLength(4);
    for (const row of rows) {
      expect(row.search_key).toBe(foldSearchText(row.name));
    }
  });

  it.each(['groesser', 'grosser', 'größer', 'GRÖẞER', 'oel', 'Öl'])(
    'list and Strg+K find "größer Öl" for "%s"',
    async (search) => {
      expect(await list(search)).toContain(AUDIT);
      expect((await palette(search)).map((hit) => hit.title)).toContain(AUDIT);
    },
  );

  it('ranks the literal hit before the folded one in Strg+K and keeps both in the list', async () => {
    const hits = await palette('grosser');
    expect(hits.map((hit) => hit.title)).toEqual([EXACT, AUDIT]);
    expect(hits.every((hit) => !hit.fuzzy)).toBe(true);
    expect(await list('grosser')).toEqual([AUDIT, EXACT]);
  });

  it('stays inside the tenant', async () => {
    expect(await list('groesser', otherToken)).toEqual([
      'Fremd Bremsscheibe größer',
    ]);
    expect((await palette('oel', otherToken)).length).toBe(0);
    expect(await list('groesser')).not.toContain('Fremd Bremsscheibe größer');
  });

  it.each([
    ['Bremscheibe', AUDIT],
    ['Oil Filtr', FILTER],
  ])(
    'leaves the list empty for "%s" and offers the similar part for "Meinten Sie"',
    async (search, expected) => {
      expect(await list(search)).toEqual([]);
      expect(await palette(search)).toContainEqual(
        expect.objectContaining({ title: expected, fuzzy: true }),
      );
    },
  );

  it('answers list and Strg+K below 1 second with 8000 articles', async () => {
    await seed(
      tenantId,
      Array.from({ length: BULK_ITEMS }, (_, i) => `Lagerteil Dichtung ${i}`),
      'BULK',
    );
    for (const search of ['groesser', 'Bremscheibe', 'Dichtung 4711']) {
      for (const run of [list, palette]) {
        const startedAt = performance.now();
        await run(search);
        expect(performance.now() - startedAt).toBeLessThan(1000);
      }
    }
  }, 60_000);
});
