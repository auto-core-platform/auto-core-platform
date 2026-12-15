import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { foldSearchText, phoneticCodes } from '../src/search/phonetic.js';
import { createE2eApp, createE2eTenant } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  runWithTenantContext,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

type Scope = Awaited<ReturnType<typeof createE2eTenant>>;
type Hit = { id: string; title: string; fuzzy?: boolean };

/**
 * AUT-1250: phonetic (Kölner Phonetik) and folded (ß/ss, umlaut, accent) customer name search through the DB-trigger
 * maintained columns, in the customer list and in the global search (Strg+K), tenant-scoped.
 */
describe('Customer phonetic and folded name search (AUT-1250)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let primary: Scope;
  let other: Scope;
  const id: Record<string, string> = {};

  async function seed(scope: Scope, key: string, first: string, last: string) {
    const customer = await scope.prisma.customer.create({
      data: {
        tenant_id: scope.tenantId,
        type: 'PRIVATE',
        first_name: first,
        last_name: last,
      },
    });
    id[key] = customer.id;
    return customer;
  }

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    [primary, other] = await Promise.all([
      createE2eTenant(app, prisma, 'customer-phonetic-primary'),
      createE2eTenant(app, prisma, 'customer-phonetic-other'),
    ]);
    await seed(primary, 'mayer', 'Hans', 'Mayer');
    await seed(primary, 'schmidt', 'Eva', 'Schmidt');
    await seed(primary, 'grossmann', 'Karl', 'Größmann');
    await seed(primary, 'ozturk', 'Ali', 'Öztürk');
    await seed(primary, 'decoy', 'Erika', 'Beispiel');
    await seed(other, 'otherMayer', 'Hans', 'Mayer');
  });

  afterAll(async () => {
    if (!app) return;
    try {
      for (const scope of [primary, other]) {
        if (scope) await cleanupTestTenantGraph(prisma, scope.tenantId);
      }
    } finally {
      await teardownTestApp(app, prisma);
    }
  });

  const rowOf = (customerId: string) =>
    runWithTenantContext(primary.tenantId, () =>
      prisma.customer.findFirstOrThrow({ where: { id: customerId } }),
    );

  const list = async (search: string) => {
    const response = await request(app.getHttpServer())
      .get('/api/customers')
      .query({ search, pageSize: '25' })
      .set('Authorization', `Bearer ${primary.authToken}`)
      .expect(200);
    return (response.body.data as { id: string }[]).map((row) => row.id);
  };

  const globalHits = async (q: string): Promise<Hit[]> => {
    const response = await request(app.getHttpServer())
      .get('/api/search')
      .query({ q })
      .set('Authorization', `Bearer ${primary.authToken}`)
      .expect(200);
    const group = (
      response.body.groups as { type: string; results: Hit[] }[]
    ).find((g) => g.type === 'customer');
    return group?.results ?? [];
  };

  it('keeps the name columns in sync by trigger (insert and update)', async () => {
    const row = await rowOf(id.grossmann);
    expect(row.search_key).toBe('karl grossmann');
    // The SQL functions and the TS port must agree, else query and stored codes diverge.
    expect([...row.phonetic_codes].sort()).toEqual(
      phoneticCodes(['Karl', 'Größmann']).sort(),
    );
    await runWithTenantContext(primary.tenantId, () =>
      prisma.customer.update({
        where: { id: id.decoy },
        data: { last_name: 'Meyer' },
      }),
    );
    const updated = await rowOf(id.decoy);
    expect(updated.phonetic_codes).toContain('67');
    await runWithTenantContext(primary.tenantId, () =>
      prisma.customer.update({
        where: { id: id.decoy },
        data: { last_name: 'Beispiel' },
      }),
    );
  });

  it.each(['Grossmann', 'Groessmann', 'Größmann'])(
    'list finds Größmann for "%s"',
    async (search) => {
      expect(await list(search)).toEqual([id.grossmann]);
    },
  );

  it('list finds Öztürk for "Ozturk"', async () => {
    expect(await list('Ozturk')).toEqual([id.ozturk]);
  });

  it.each([
    ['Grossmann', 'grossmann'],
    ['Groessmann', 'grossmann'],
    ['Ozturk', 'ozturk'],
  ])('Strg+K finds the ß/ö customer for "%s"', async (q, key) => {
    const hits = await globalHits(q);
    expect(hits.map((hit) => hit.id)).toContain(id[key]);
  });

  it.each([
    ['Đorđević', 'Đorđević'],
    ['Łukasz', 'Łukasz'],
    ['Michał', 'Michał'],
  ])(
    'stored columns equal the TS fold and codes for "%s" and the exact spelling is found',
    async (last, search) => {
      const created = await seed(primary, `parity-${last}`, 'Test', last);
      const row = await rowOf(created.id);
      expect(row.search_key).toBe(foldSearchText(`Test ${last}`));
      expect([...row.phonetic_codes].sort()).toEqual(
        phoneticCodes(['Test', last]).sort(),
      );
      expect(await list(search)).toEqual([created.id]);
      expect(await list(foldSearchText(search))).toContain(created.id);
    },
  );

  it('keeps vendor and employee phonetic codes in sync by trigger', async () => {
    const [vendor, employee] = await runWithTenantContext(
      primary.tenantId,
      async () =>
        Promise.all([
          prisma.vendor.create({
            data: { tenant_id: primary.tenantId, name: 'Hans Mayer KG' },
          }),
          prisma.employee.create({
            data: {
              tenant_id: primary.tenantId,
              name: 'Eva Schmidt',
              role: 'OTHER',
            },
          }),
        ]),
    );
    expect(vendor.phonetic_codes).toEqual(
      expect.arrayContaining(phoneticCodes(['Hans Mayer KG'])),
    );
    expect(vendor.phonetic_codes).toContain('67');
    expect(employee.phonetic_codes).toContain('862');
    const hits = await globalHits('Meier');
    expect(hits.map((hit) => hit.id)).not.toContain(vendor.id);
  });

  it('Strg+K "Meier" finds Mayer as a phonetic hit, own tenant only', async () => {
    const hits = await globalHits('Meier');
    expect(hits.map((hit) => hit.id)).toEqual([id.mayer]);
    expect(hits[0].fuzzy).toBe(true);
    expect(hits.map((hit) => hit.id)).not.toContain(id.otherMayer);
  });

  it('Strg+K "Schmitt" finds Schmidt; an unrelated name finds nothing phonetically', async () => {
    expect((await globalHits('Schmitt')).map((hit) => hit.id)).toEqual([
      id.schmidt,
    ]);
    expect(await globalHits('Zzzzqx')).toEqual([]);
  });

  it('uses the trigram and GIN indexes (EXPLAIN)', async () => {
    // SET LOCAL inside one transaction: EXPLAIN runs on the same connection and the setting cannot leak.
    const plans = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
      const plan = async (sql: string) =>
        (await tx.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(`EXPLAIN ${sql}`))
          .map((row) => row['QUERY PLAN'])
          .join('\n');
      return {
        folded: await plan(
          `SELECT id FROM customers WHERE search_key LIKE '%grossmann%'`,
        ),
        phonetic: await plan(
          `SELECT id FROM customers WHERE phonetic_codes @> ARRAY['67']`,
        ),
      };
    });
    expect(plans.folded).toContain('customers_search_key_trgm_idx');
    expect(plans.phonetic).toContain('customers_phonetic_codes_idx');
  });
});
