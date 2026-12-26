import { INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import request from 'supertest';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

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
});
