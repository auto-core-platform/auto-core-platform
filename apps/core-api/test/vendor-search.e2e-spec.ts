import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './helpers/firebase-auth-e2e-mocks.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const IBAN = 'AT611904300234573201';
const BULK = 2500;
const LIMIT_MS = 300;

type Hit = { id: string; title: string; subtitle: string; fuzzy?: true };

describe('Supplier search (AUT-3706 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let otherTenant: TestTenantResult;
  let owner: string;
  let sales: string;
  let scopeContext: string;
  let mueller: string;
  let oesterreicher: string;
  let bosch: string;

  beforeAll(async () => {
    stubFirebaseAdminAuthForCustomClaimsE2e();
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'aut3706');
    otherTenant = await createTestTenant(basePrisma, 'aut3706-other');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    const auth = app.get(AuthService);
    owner = `Bearer ${createTestAuthToken(auth, tenant, {
      auth_time: 1_700_000_000,
    })}`;
    sales = await createMemberBearer(basePrisma, auth, tenant, 'SALES');
    const handshake = await request(app.getHttpServer())
      .post('/api/auth/scope-context')
      .set('Authorization', owner)
      .expect(200);
    scopeContext = handshake.body.scopeContext as string;

    const create = async (name: string, data: Record<string, unknown> = {}) =>
      (
        await prisma.vendor.create({
          data: { tenant_id: tenant.tenantId, name, ...data },
        })
      ).id;
    mueller = await create('Müller Teile GmbH', {
      own_customer_number: 'KD-77-4711',
      phone: '+43 732 123 45 67',
      contacts: [{ name: 'Petra Huber', phone: '0664 99 88 777' }],
      vat_id: 'ATU12345675',
      address_street: 'Hauptstraße 5',
      address_zip: '4020',
      address_city: 'Linz',
      iban: IBAN,
    });
    oesterreicher = await create('Österreicher Handel');
    bosch = await create('Bosch Service');
    // The records the UID used to suggest: same phonetic code as "ATU".
    await create('Audi Parts Direct');
    await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Otto',
        last_name: 'Auda',
      },
    });
    await createTenantAwarePrisma(
      basePrisma,
      otherTenant.tenantId,
    ).vendor.create({
      data: {
        tenant_id: otherTenant.tenantId,
        name: 'Fremd GmbH',
        own_customer_number: 'KD-77-4711',
        vat_id: 'ATU12345675',
      },
    });
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, otherTenant.tenantId);
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  const get = (path: string, query: Record<string, string>, bearer = owner) =>
    request(app.getHttpServer())
      .get(path)
      .query(query)
      .set('Authorization', bearer)
      .set(SCOPE_CONTEXT_HEADER, scopeContext)
      .expect(200);

  async function listIds(search: string, bearer = owner) {
    const res = await get('/api/vendors', { search, page: '1' }, bearer);
    return (res.body.data as { id: string }[]).map((row) => row.id);
  }

  async function cursorRows(search: string) {
    const res = await get('/api/vendors', { pagination: 'cursor', search });
    return res.body.data as { id: string; search_match?: unknown }[];
  }

  async function paletteHits(q: string, bearer = owner) {
    const res = await get('/api/search', { q, types: 'vendor' }, bearer);
    return res.body.groups[0].results as Hit[];
  }

  it.each([
    ['our customer number', 'KD-77-4711'],
    ['our customer number without dashes', 'KD774711'],
    ['switchboard phone', '0732 1234567'],
    ['contact phone', '0664/9988777'],
    ['contact person', 'Huber'],
    ['UID', 'ATU12345675'],
    ['city', 'Linz'],
    ['postal code', '4020'],
    ['IBAN', 'AT61 1904 3002 3457 3201'],
    ['reversed words', 'GmbH Müller'],
    ['words apart', 'Müller Teile'],
    ['name without umlaut', 'Muller'],
  ])(
    'WHEN the %s "%s" is searched THEN list and Strg+K find the supplier',
    async (_label, term) => {
      expect(await listIds(term)).toEqual([mueller]);
      expect((await cursorRows(term)).map((row) => row.id)).toEqual([mueller]);
      expect((await paletteHits(term)).map((hit) => hit.id)).toContain(mueller);
    },
  );

  it.each([
    ['Oesterreicher', () => oesterreicher],
    ['Bosh', () => bosch],
  ])(
    'WHEN "%s" is searched THEN list and Strg+K find the supplier',
    async (term, id) => {
      expect(await listIds(term)).toEqual([id()]);
      expect((await cursorRows(term)).map((row) => row.id)).toEqual([id()]);
      expect((await paletteHits(term)).map((hit) => hit.id)).toContain(id());
    },
  );

  it('WHEN a hit is not explained by the name THEN list and Strg+K say why', async () => {
    const [row] = await cursorRows('Huber');
    expect(row.search_match).toEqual({
      field: 'contact',
      value: 'Petra Huber',
    });
    const [hit] = await paletteHits('Huber');
    expect(hit.subtitle).toContain('Ansprechpartner Petra Huber');
  });

  it('WHEN a UID is searched in Strg+K THEN no other record is suggested', async () => {
    const res = await get('/api/search', { q: 'ATU12345675' });
    const hits = (res.body.groups as { results: Hit[] }[]).flatMap(
      (group) => group.results,
    );
    expect(hits.map((hit) => hit.id)).toEqual([mueller]);
  });

  it('WHEN nothing matches THEN list and Strg+K stay empty', async () => {
    expect(await listIds('Zzyzx-9999')).toEqual([]);
    expect(await paletteHits('Zzyzx-9999')).toEqual([]);
  });

  it('WHEN the member may not see bank details THEN the IBAN finds nothing', async () => {
    expect(await listIds(IBAN, sales)).toEqual([]);
    expect(await paletteHits(IBAN, sales)).toEqual([]);
    const [hit] = await paletteHits(IBAN);
    expect(hit.subtitle).toContain('IBAN');
    expect(hit.subtitle).not.toContain(IBAN);
  });

  describe('deactivated supplier (AUT-3716)', () => {
    let retired: string;

    beforeAll(async () => {
      retired = (
        await prisma.vendor.create({
          data: {
            tenant_id: tenant.tenantId,
            name: 'Stillgelegt Teile',
            is_active: false,
          },
        })
      ).id;
    });

    const inactiveMatches = async (search: string) =>
      (
        await get('/api/vendors', {
          search,
          onlyInactive: 'true',
          page: '1',
          pageSize: '1',
        })
      ).body as { data: { id: string }[]; meta: { total: number } };

    it('WHEN its name is searched THEN the list counts one inactive match and includeInactive shows it', async () => {
      expect(await listIds('Stillgelegt')).toEqual([]);
      const matches = await inactiveMatches('Stillgelegt');
      expect(matches.meta.total).toBe(1);
      expect(matches.data.map((row) => row.id)).toEqual([retired]);
      const all = await get('/api/vendors', {
        search: 'Stillgelegt',
        includeInactive: 'true',
        page: '1',
      });
      expect((all.body.data as { id: string }[]).map((row) => row.id)).toEqual([
        retired,
      ]);
    });

    it('WHEN only active suppliers match THEN no inactive match is counted', async () => {
      expect((await inactiveMatches('Bosch')).meta.total).toBe(0);
    });

    it('WHEN its name is searched in Strg+K THEN it is marked inactive and follows the active hits', async () => {
      const hits = await paletteHits('Teile');
      expect(hits.map((hit) => hit.id)).toEqual([mueller, retired]);
      expect(hits[1]).toMatchObject({ inactive: true });
      expect(hits[1].subtitle).toContain('Inaktiv');
    });
  });

  it(`WHEN the tenant has ${BULK} suppliers THEN list and Strg+K answer under ${LIMIT_MS} ms`, async () => {
    await prisma.vendor.createMany({
      data: Array.from({ length: BULK }, (_, i) => ({
        tenant_id: tenant.tenantId,
        name: `Lieferant ${i}`,
        own_customer_number: `KN-${i}`,
        phone: `+43 1 ${100000 + i}`,
        contacts: [{ name: `Kontakt ${i}` }],
      })),
    });
    const median = async (run: () => Promise<unknown>) => {
      const times: number[] = [];
      for (let i = 0; i < 5; i++) {
        const start = performance.now();
        await run();
        times.push(performance.now() - start);
      }
      return times.sort((a, b) => a - b)[2];
    };
    for (const term of ['Huber', 'Bosh']) {
      expect(await median(() => cursorRows(term))).toBeLessThan(LIMIT_MS);
      expect(await median(() => paletteHits(term))).toBeLessThan(LIMIT_MS);
    }
  });
});
