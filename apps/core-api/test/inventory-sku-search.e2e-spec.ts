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
/** Contains "ol", the folded form of "Öl", inside a word. */
const BOLT = 'Audit Radbolzen';
const BULK_ITEMS = 8000;

interface Hit {
  title: string;
  fuzzy?: boolean;
}

describe('Inventory SKU search ignores separators and case (e2e, AUT-1447)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tokenA: string;
  let tokenB: string;
  let tenantAId: string;
  let tenantBId: string;
  const scopeContexts = new Map<string, string>();

  const seed = async (tenantId: string, sku: string, name = `Part ${sku}`) => {
    const prisma = createTenantAwarePrisma(basePrisma, tenantId);
    await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku,
        name,
        retail_price: new Prisma.Decimal(10),
      },
    });
  };

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get<PrismaService>(PrismaService);
    const authService = app.get(AuthService);
    const tenantA = await createTestTenant(basePrisma, 'sku-search-a');
    const tenantB = await createTestTenant(basePrisma, 'sku-search-b');
    tenantAId = tenantA.tenantId;
    tenantBId = tenantB.tenantId;
    tokenA = createTestAuthToken(authService, tenantA);
    tokenB = createTestAuthToken(authService, tenantB);
    for (const token of [tokenA, tokenB]) {
      const handshake = await request(app.getHttpServer())
        .post('/api/auth/scope-context')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      scopeContexts.set(token, handshake.body.scopeContext as string);
    }
    await seed(tenantAId, 'OF-1007-MAH');
    await seed(tenantAId, '06J-115-561-B');
    await seed(tenantAId, 'ZZ-9999-OTHER');
    await seed(tenantBId, 'OF-1007-MAH');
    // AUT-3129: "öl" must not match the "L" in these part numbers.
    await seed(tenantAId, 'WB-1040-HEL', 'Wischerblatt');
    await seed(tenantAId, 'SP-1011-VAL', 'Zündkerze');
    await seed(tenantAId, 'OIL-1021-MAH', 'Motoröl 5W-30');
    await seed(tenantAId, 'ÖL-2000', 'Additiv');
    await seed(tenantBId, 'OIL-1022-MAH', 'Getriebeöl');
  });

  afterAll(async () => {
    for (const id of [tenantAId, tenantBId]) {
      if (id) await cleanupTestTenantGraph(basePrisma, id);
    }
    await teardownTestApp(app, basePrisma);
  });

  const skus = async (
    token: string,
    search: string,
    pagination: 'offset' | 'cursor',
  ) => {
    const res = await request(app.getHttpServer())
      .get('/api/inventory')
      .query({
        search,
        pagination,
        ...(pagination === 'cursor' ? { limit: 50 } : { pageSize: 50 }),
      })
      .set('Authorization', `Bearer ${token}`)
      .set(SCOPE_CONTEXT_HEADER, scopeContexts.get(token) ?? '')
      .expect(200);
    return (res.body.data as { sku: string }[]).map((row) => row.sku);
  };

  it('stores the SKU without separators in the generated column', async () => {
    const rows = await basePrisma.$queryRaw<
      { sku: string; sku_search: string }[]
    >(
      Prisma.sql`SELECT "sku", "sku_search" FROM "catalog_items" WHERE "tenant_id" = ${tenantAId} AND "sku" IN ('OF-1007-MAH', '06J-115-561-B') ORDER BY "sku"`,
    );
    expect(rows).toEqual([
      { sku: '06J-115-561-B', sku_search: '06J115561B' },
      { sku: 'OF-1007-MAH', sku_search: 'OF1007MAH' },
    ]);
  });

  it('Strg+K returns only parts with "öl" in the name or number for "öl" (AUT-3129)', async () => {
    const titles = async (token: string, q: string) => {
      const res = await request(app.getHttpServer())
        .get('/api/search')
        .query({ q, types: 'part' })
        .set('Authorization', `Bearer ${token}`)
        .set(SCOPE_CONTEXT_HEADER, scopeContexts.get(token) ?? '')
        .expect(200);
      const groups = res.body.groups as { results: { title: string }[] }[];
      return groups
        .flatMap((group) => group.results.map((row) => row.title))
        .sort();
    };

    expect(await titles(tokenA, 'öl')).toEqual(['Additiv', 'Motoröl 5W-30']);
    expect(await titles(tokenB, 'öl')).toEqual(['Getriebeöl']);
    expect(await titles(tokenA, 'of1007')).toEqual(['Part OF-1007-MAH']);
  });

  describe.each(['offset', 'cursor'] as const)('%s path', (pagination) => {
    it.each(['of1007', 'OF 1007', 'of-1007-mah', 'OF/1007.MAH'])(
      'finds OF-1007-MAH for "%s"',
      async (search) => {
        expect(await skus(tokenA, search, pagination)).toEqual(['OF-1007-MAH']);
      },
    );

    it('finds 06J-115-561-B for "06J115561B"', async () => {
      expect(await skus(tokenA, '06J115561B', pagination)).toEqual([
        '06J-115-561-B',
      ]);
    });

    it('does not show the tenant A part to tenant B, nor tenant B data to tenant A', async () => {
      expect(await skus(tokenB, '06J115561B', pagination)).toEqual([]);
      expect(await skus(tokenB, 'of1007', pagination)).toEqual(['OF-1007-MAH']);
      expect(await skus(tokenA, 'of1007', pagination)).toHaveLength(1);
    });

    it('keeps identifiers exact: a typo does not match', async () => {
      expect(await skus(tokenA, 'of1008', pagination)).toEqual([]);
    });

    it('finds only parts with "öl" in the name or number for "öl" (AUT-3129)', async () => {
      expect((await skus(tokenA, 'öl', pagination)).sort()).toEqual([
        'OIL-1021-MAH',
        'ÖL-2000',
      ]);
      expect(await skus(tokenB, 'öl', pagination)).toEqual(['OIL-1022-MAH']);
    });
  });

  describe('umlauts, transcriptions and ß/ss are equal (AUT-3131)', () => {
    let token: string;
    let otherToken: string;
    let tenantId: string;
    let otherTenantId: string;

    const seedNames = async (
      tenant: string,
      names: string[],
      prefix: string,
    ) => {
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
      await seedNames(tenantId, [AUDIT, EXACT, MIXED, FILTER, BOLT], 'AUD');
      await seedNames(otherTenantId, ['Fremd Bremsscheibe größer'], 'OTH');
    });

    afterAll(async () => {
      for (const id of [tenantId, otherTenantId]) {
        if (id) await cleanupTestTenantGraph(basePrisma, id);
      }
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
      return (res.body.groups as { results: Hit[] }[]).flatMap(
        (g) => g.results,
      );
    };

    it('stores the folded name exactly as foldSearchText() folds the search word', async () => {
      const rows = await basePrisma.$queryRaw<
        { name: string; search_key: string }[]
      >(
        Prisma.sql`SELECT "name", "search_key" FROM "catalog_items" WHERE "tenant_id" = ${tenantId}`,
      );
      expect(rows).toHaveLength(5);
      for (const row of rows) {
        expect(row.search_key).toBe(foldSearchText(row.name));
      }
    });

    it.each(['groesser', 'größer', 'GRÖẞER', 'oel', 'Öl'])(
      'list and Strg+K find "größer Öl" for "%s"',
      async (search) => {
        expect(await list(search)).toContain(AUDIT);
        expect((await palette(search)).map((hit) => hit.title)).toContain(
          AUDIT,
        );
      },
    );

    it('shows only the literal hit in the list and ranks it first in Strg+K', async () => {
      expect(await list('grosser')).toEqual([EXACT]);
      const hits = await palette('grosser');
      expect(hits.map((hit) => hit.title)).toEqual([EXACT, AUDIT]);
      expect(hits.every((hit) => !hit.fuzzy)).toBe(true);
    });

    it('finds "größer" for "grosser" where no name is spelled that way', async () => {
      expect(await list('grosser', otherToken)).toEqual([
        'Fremd Bremsscheibe größer',
      ]);
    });

    it.each(['Öl', 'oel'])('does not list a bolt for "%s"', async (search) => {
      expect(await list(search)).toEqual([AUDIT]);
      expect((await palette(search)).map((hit) => hit.title)).toEqual([AUDIT]);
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
      await seedNames(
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
});
