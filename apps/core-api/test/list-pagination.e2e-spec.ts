import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { scopedListRequest } from './helpers/list-scope-context.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** Cursor-mode lists: [name, path, extra query the list needs in cursor mode]. */
const CURSOR_LISTS: Array<[string, string, Record<string, string>]> = [
  ['customers', '/api/customers', {}],
  ['vehicles', '/api/vehicles', {}],
  ['workshop orders', '/api/workshop/orders', {}],
  ['workshop estimates', '/api/workshop/estimates', {}],
  ['invoices', '/api/sales/invoices', {}],
  ['credit notes', '/api/credit-notes', {}],
  ['sales orders', '/api/sales-orders', {}],
  ['purchase orders', '/api/purchase-orders', {}],
  ['purchase invoices', '/api/purchase-invoices', {}],
  ['vendors', '/api/vendors', {}],
  ['tyre sets', '/api/tyre-sets', {}],
  ['inventory', '/api/inventory', {}],
  ['inventory counts', '/api/inventory-counts', {}],
  ['vehicle stock', '/api/vehicle-stock', { stock_status: 'IN_STOCK' }],
];

/** Page-mode lists the web app calls with `page` and `pageSize`. */
const PAGE_LISTS: Array<[string, string]> = [
  ['customers', '/api/customers'],
  ['vehicles', '/api/vehicles'],
  ['workshop orders', '/api/workshop/orders'],
  ['inventory', '/api/inventory'],
  ['vehicle stock', '/api/vehicle-stock'],
];

describe('List pagination contract over HTTP (AUT-2619)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let bearer: string;
  let scopeContext: string;

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'list-pagination');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    bearer = `Bearer ${createTestAuthToken(app.get(AuthService), tenant, {
      auth_time: 1_700_000_000,
    })}`;
    const handshake = await request(app.getHttpServer())
      .post('/api/auth/scope-context')
      .set('Authorization', bearer)
      .expect(200);
    scopeContext = handshake.body.scopeContext as string;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  function cursorList(
    path: string,
    extra: Record<string, string>,
    limit?: string,
  ) {
    return scopedListRequest(app, path, bearer, scopeContext).query({
      pagination: 'cursor',
      ...extra,
      ...(limit === undefined ? {} : { limit }),
    });
  }

  describe.each(CURSOR_LISTS)('cursor mode of %s', (_name, path, extra) => {
    it.each(['-1', '0', 'abc', '1.5'])(
      'WHEN limit=%s THEN 400 INVALID_PAGINATION',
      async (limit) => {
        const res = await cursorList(path, extra, limit).expect(400);
        expect(res.body.code).toBe('INVALID_PAGINATION');
      },
    );

    it('WHEN no limit is sent THEN the page size is 50', async () => {
      const res = await cursorList(path, extra).expect(200);
      expect(res.body.meta.limit).toBe(50);
    });

    it('WHEN limit=100000 THEN it is capped at the maximum, never an error', async () => {
      const res = await cursorList(path, extra, '100000').expect(200);
      expect(res.body.meta.limit).toBeLessThanOrEqual(100);
    });
  });

  describe.each(PAGE_LISTS)('page mode of %s', (_name, path) => {
    const get = (query: Record<string, string | undefined>) =>
      request(app.getHttpServer())
        .get(path)
        .query(query)
        .set('Authorization', bearer);

    it.each([
      { page: 'abc' },
      { page: '-5' },
      { pageSize: 'abc' },
      { pageSize: '-1' },
      { pageSize: '0' },
    ])('WHEN %j is sent THEN 400 INVALID_PAGINATION', async (query) => {
      const res = await get(query).expect(400);
      expect(res.body.code).toBe('INVALID_PAGINATION');
    });

    it('WHEN the values the web app sends are valid THEN 200 with that page size', async () => {
      const res = await get({ page: '1', pageSize: '25' }).expect(200);
      expect(res.body.meta.pageSize).toBeLessThanOrEqual(25);
    });
  });

  it.each([
    ['customers', '/api/customers'],
    ['vehicles', '/api/vehicles'],
    ['workshop orders', '/api/workshop/orders'],
  ])(
    'WHEN limit is sent in page mode of %s THEN it is rejected',
    async (_n, path) => {
      const res = await request(app.getHttpServer())
        .get(path)
        .query({ limit: '10' })
        .set('Authorization', bearer)
        .expect(400);
      expect(res.body.code).toBe('INVALID_PAGINATION');
    },
  );

  it.each(['0', '-1', 'abc', '999999999999'])(
    'WHEN the invoice list gets page=%s THEN 400 INVALID_PAGINATION',
    async (page) => {
      const res = await request(app.getHttpServer())
        .get('/api/sales/invoices')
        .query({ page })
        .set('Authorization', bearer)
        .expect(400);
      expect(res.body.code).toBe('INVALID_PAGINATION');
    },
  );

  it('WHEN a customer list is requested in page mode without pageSize THEN the default is 50', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/customers')
      .set('Authorization', bearer)
      .expect(200);
    expect(res.body.meta.pageSize).toBe(50);
  });

  it('WHEN the estimate list gets pageSize=500 THEN it is capped at 100, and abc gives 400', async () => {
    const capped = await request(app.getHttpServer())
      .get('/api/workshop/estimates')
      .query({ pageSize: '500' })
      .set('Authorization', bearer)
      .expect(200);
    expect(capped.body.meta.page_size).toBe(100);
    const bad = await request(app.getHttpServer())
      .get('/api/workshop/estimates')
      .query({ pageSize: 'abc' })
      .set('Authorization', bearer)
      .expect(400);
    expect(bad.body.code).toBe('INVALID_PAGINATION');
  });

  it('WHEN the vendor list is requested without pageSize THEN meta reports the 50 rows it used', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/vendors')
      .query({ search: 'x' })
      .set('Authorization', bearer)
      .expect(200);
    expect(res.body.meta.pageSize).toBe(50);
  });

  it('WHEN the vehicle-stock offset list gets limit=-1 or page=abc THEN 400, and no limit gives 50', async () => {
    for (const query of [{ limit: '-1' }, { page: 'abc' }]) {
      const res = await request(app.getHttpServer())
        .get('/api/vehicle-stock')
        .query(query)
        .set('Authorization', bearer)
        .expect(400);
      expect(res.body.code).toBe('INVALID_PAGINATION');
    }
    const ok = await request(app.getHttpServer())
      .get('/api/vehicle-stock')
      .set('Authorization', bearer)
      .expect(200);
    expect(ok.body.meta.pageSize ?? ok.body.meta.limit).toBe(50);
  });

  it.each([
    { page: 'abc' },
    { page: '-5' },
    { limit: 'abc' },
    { limit: '-1' },
    { limit: '0' },
  ])(
    'WHEN the credit-note list gets %j THEN 400 INVALID_PAGINATION',
    async (query) => {
      const res = await request(app.getHttpServer())
        .get('/api/credit-notes')
        .query(query)
        .set('Authorization', bearer)
        .expect(400);
      expect(res.body.code).toBe('INVALID_PAGINATION');
    },
  );
});
