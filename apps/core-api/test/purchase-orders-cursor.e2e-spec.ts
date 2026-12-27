import { jest } from '@jest/globals';
import { INestApplication } from '@nestjs/common';
import { PurchaseOrderStatus } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { decodeListCursor } from '../src/common/list-cursor/list-cursor.codec.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './helpers/firebase-auth-e2e-mocks.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const ORDERS = '/api/purchase-orders';
const COUNT = '/api/purchase-orders/capped-count';

describe('Purchase orders cursor list (AUT-961 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let otherTenant: TestTenantResult;
  let siteId: string;
  let otherSiteId: string;
  let vendorId: string;
  let bearer: string;
  let scopeContext: string;
  let scopeContextDigest: string;
  let orderSeq = 0;
  const originalTz = process.env.TZ;

  beforeAll(async () => {
    // Scenario 1 runs under a non-UTC runtime (Node re-reads TZ when it is assigned).
    process.env.TZ = 'Pacific/Auckland';
    stubFirebaseAdminAuthForCustomClaimsE2e();
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'po-cursor');
    otherTenant = await createTestTenant(basePrisma, 'po-cursor-other');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    const mainSite = await prisma.site.findFirstOrThrow({
      where: { id: siteId, tenant_id: tenant.tenantId },
      select: { legal_entity_id: true },
    });
    otherSiteId = (
      await prisma.site.create({
        data: {
          tenant_id: tenant.tenantId,
          legal_entity_id: mainSite.legal_entity_id,
          code: 'BRANCH-2',
          name: 'Branch 2',
          is_active: true,
        },
      })
    ).id;
    vendorId = (
      await prisma.vendor.create({
        data: {
          tenant_id: tenant.tenantId,
          name: 'Cursor Vendor',
          email: `po-cursor-${Date.now()}@example.com`,
          account_number: 'POC1',
        },
      })
    ).id;

    bearer = `Bearer ${createTestAuthToken(app.get(AuthService), tenant, {
      auth_time: 1_700_000_000,
    })}`;
    const handshake = await request(app.getHttpServer())
      .post('/api/auth/scope-context')
      .set('Authorization', bearer)
      .expect(200);
    scopeContext = handshake.body.scopeContext as string;
    scopeContextDigest = handshake.body.scopeContextDigest as string;
  });

  beforeEach(async () => {
    await prisma.purchaseOrderItem.deleteMany({
      where: { tenant_id: tenant.tenantId },
    });
    await prisma.purchaseOrder.deleteMany({
      where: { tenant_id: tenant.tenantId },
    });
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await prisma.purchaseOrderItem.deleteMany({
      where: { tenant_id: tenant.tenantId },
    });
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
    await prisma.purchaseOrder.deleteMany({
      where: { tenant_id: tenant.tenantId },
    });
    await cleanupTestTenantGraph(prisma, otherTenant.tenantId);
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  async function seedOrders(
    rows: Array<{
      createdAt?: Date;
      order_number?: string;
      status?: PurchaseOrderStatus;
      site_id?: string;
    }>,
  ) {
    await prisma.purchaseOrder.createMany({
      data: rows.map((row) => ({
        tenant_id: tenant.tenantId,
        site_id: row.site_id ?? siteId,
        vendor_id: vendorId,
        order_number: row.order_number ?? `PO-CUR-${++orderSeq}`,
        status: row.status ?? PurchaseOrderStatus.DRAFT,
        ...(row.createdAt ? { createdAt: row.createdAt } : {}),
      })),
    });
  }

  function list(
    query: Record<string, string>,
    context: string | null = scopeContext,
  ) {
    const req = request(app.getHttpServer())
      .get(ORDERS)
      .query({ pagination: 'cursor', ...query })
      .set('Authorization', bearer);
    return context === null ? req : req.set(SCOPE_CONTEXT_HEADER, context);
  }

  function count(
    query: Record<string, string> = {},
    context: string | null = scopeContext,
  ) {
    const req = request(app.getHttpServer())
      .get(COUNT)
      .query(query)
      .set('Authorization', bearer);
    return context === null ? req : req.set(SCOPE_CONTEXT_HEADER, context);
  }

  async function pageAll(query: Record<string, string>) {
    const seen: string[] = [];
    const cursors: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await list({
        ...query,
        ...(cursor ? { cursor } : {}),
      }).expect(200);
      seen.push(...(page.body.data as { id: string }[]).map((row) => row.id));
      cursor = page.body.meta.nextCursor ?? undefined;
      if (cursor) cursors.push(cursor);
    } while (cursor);
    return { seen, cursors };
  }

  // Regression: a local-time or second-precision cursor value skips or repeats rows that share a timestamp.
  it('purchaseOrders_static_timestamp_roundtrip', async () => {
    const tiedLate = new Date(Date.UTC(2026, 2, 29, 0, 30, 0, 120));
    const tiedEarly = new Date(Date.UTC(2026, 2, 28, 23, 59, 59, 999));
    await seedOrders([
      { createdAt: tiedLate },
      { createdAt: tiedLate },
      { createdAt: tiedLate },
      { createdAt: tiedEarly },
      { createdAt: tiedEarly },
      { createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 0, 1)) },
      { createdAt: new Date(Date.UTC(2026, 5, 1, 12)) },
    ]);
    const stored = await prisma.purchaseOrder.findMany({
      where: { tenant_id: tenant.tenantId },
      select: { id: true, createdAt: true },
    });
    const byTuple = (direction: 1 | -1) =>
      [...stored]
        .sort(
          (a, b) =>
            direction * (a.createdAt.getTime() - b.createdAt.getTime()) ||
            direction * (a.id < b.id ? -1 : 1),
        )
        .map((row) => row.id);
    const createdById = new Map(
      stored.map((row) => [row.id, row.createdAt.toISOString()]),
    );

    // Default (no sort) is createdAt DESC, id DESC (the offset default).
    const defaultPage = await list({ limit: '2' }).expect(200);
    expect(defaultPage.body.meta).toMatchObject({
      hasNextPage: true,
      limit: 2,
      scopeContextDigest,
    });
    expect(
      (defaultPage.body.data as { id: string }[]).map((r) => r.id),
    ).toEqual(byTuple(-1).slice(0, 2));

    for (const [sortDirection, expected] of [
      ['asc', byTuple(1)],
      ['desc', byTuple(-1)],
    ] as const) {
      const { seen, cursors } = await pageAll({
        sortField: 'createdAt',
        sortDirection,
        limit: '2',
      });
      expect(seen).toEqual(expected);
      const decoded = decodeListCursor(cursors[0]);
      expect(decoded?.sv).toBe(createdById.get(decoded!.id));
    }
  });

  // Regression: an uncapped or off-by-one probe reports 1000 as capped or 1001 as exact.
  it('purchaseOrders_exact_count_boundary', async () => {
    const base = Date.UTC(2026, 0, 1);
    await seedOrders(
      Array.from({ length: 1000 }, (_, index) => ({
        createdAt: new Date(base + index),
      })),
    );
    const exact = await count().expect(200);
    expect(exact.body).toMatchObject({
      count: 1000,
      isCapped: false,
      scopeContextDigest,
    });

    await seedOrders([{ createdAt: new Date(base + 5000) }]);
    const capped = await count().expect(200);
    expect(capped.body).toMatchObject({
      count: 1000,
      isCapped: true,
      scopeContextDigest,
    });
  });

  // Regression: the new count route or cursor mode bypassing `purchase.order.read`.
  it('403 list and count', async () => {
    const techBearer = await createMemberBearer(
      basePrisma,
      app.get(AuthService),
      tenant,
      'TECH',
    );
    await request(app.getHttpServer())
      .get(ORDERS)
      .query({ pagination: 'cursor' })
      .set('Authorization', techBearer)
      .set(SCOPE_CONTEXT_HEADER, scopeContext)
      .expect(403);
    await request(app.getHttpServer())
      .get(COUNT)
      .set('Authorization', techBearer)
      .set(SCOPE_CONTEXT_HEADER, scopeContext)
      .expect(403);
  });

  // Regression: another site's or tenant's orders visible in list or count (visibility widened).
  it('never lists or counts another site or tenant', async () => {
    const otherPrisma = createTenantAwarePrisma(
      basePrisma,
      otherTenant.tenantId,
    );
    const foreignVendor = await otherPrisma.vendor.create({
      data: {
        tenant_id: otherTenant.tenantId,
        name: 'Foreign Vendor',
        email: `po-foreign-${Date.now()}@example.com`,
        account_number: 'POF1',
      },
    });
    await otherPrisma.purchaseOrder.create({
      data: {
        tenant_id: otherTenant.tenantId,
        vendor_id: foreignVendor.id,
        order_number: 'FOREIGN-1',
      },
    });
    await seedOrders([
      { order_number: 'OWN-1' },
      { order_number: 'OTHER-SITE', site_id: otherSiteId },
    ]);
    const page = await list({}).expect(200);
    expect(
      (page.body.data as { order_number: string }[]).map(
        (row) => row.order_number,
      ),
    ).toEqual(['OWN-1']);
    const counted = await count().expect(200);
    expect(counted.body).toMatchObject({ count: 1, isCapped: false });
    await otherPrisma.purchaseOrder.deleteMany({
      where: { tenant_id: otherTenant.tenantId },
    });
  });

  // Regression: filters ignored in cursor mode or count; offset paging mixed into a cursor chain; missing active site.
  it('applies status and search filters, rejects bad input and a missing active site', async () => {
    await seedOrders([
      { order_number: 'MATCH-1', status: PurchaseOrderStatus.SENT },
      { order_number: 'OTHER-STATUS', status: PurchaseOrderStatus.COMPLETED },
      { order_number: 'DRAFT-1', status: PurchaseOrderStatus.DRAFT },
    ]);
    const sent = await list({ status: 'SENT' }).expect(200);
    expect(
      (sent.body.data as { order_number: string }[]).map(
        (row) => row.order_number,
      ),
    ).toEqual(['MATCH-1']);
    expect((await count({ status: 'SENT' }).expect(200)).body).toMatchObject({
      count: 1,
      isCapped: false,
    });
    expect((await count({ status: 'open' }).expect(200)).body).toMatchObject({
      count: 2,
      isCapped: false,
    });
    expect((await count({ status: 'all' }).expect(200)).body).toMatchObject({
      count: 3,
      isCapped: false,
    });
    expect(
      (await count({ search: 'cursor vendor' }).expect(200)).body,
    ).toMatchObject({ count: 3, isCapped: false });
    expect((await count({ search: 'match-1' }).expect(200)).body).toMatchObject(
      { count: 1, isCapped: false },
    );

    expect((await list({ sortField: 'status' }).expect(400)).body.code).toBe(
      'LIST_CURSOR_SORT_UNSUPPORTED',
    );
    expect((await list({ page: '2' }).expect(400)).body.code).toBe(
      'LIST_CURSOR_PARAM_FORBIDDEN',
    );
    expect((await count({ pageSize: '10' }).expect(400)).body.code).toBe(
      'LIST_CURSOR_PARAM_FORBIDDEN',
    );

    const user = await basePrisma.user.findFirstOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
    });
    await basePrisma.user.update({
      where: { id: user.id },
      data: { active_site_id: null },
    });
    try {
      for (const call of [() => list({}), () => count()]) {
        const response = await call().expect(422);
        expect(response.body.code).toBe('ACTIVE_SITE_REQUIRED');
      }
    } finally {
      await basePrisma.user.update({
        where: { id: user.id },
        data: { active_site_id: user.active_site_id },
      });
    }
  });

  // AUT-3295: offset sorts (vendor, status, value) ran their own search and filter.
  it('finds the same orders for every sort, page-based or block-based', async () => {
    const otherPrisma = createTenantAwarePrisma(
      basePrisma,
      otherTenant.tenantId,
    );
    const part = await prisma.catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: 'OF-1007-MAH',
        name: 'Oil filter',
        cost_price: 5,
        retail_price: 12,
      },
    });
    await seedOrders([
      { order_number: 'WITH-PART', status: PurchaseOrderStatus.SENT },
      { order_number: 'DONE-1', status: PurchaseOrderStatus.COMPLETED },
      { order_number: 'DRAFT-1' },
      { order_number: 'PCT-%_1' },
    ]);
    const withPart = await prisma.purchaseOrder.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, order_number: 'WITH-PART' },
    });
    await prisma.purchaseOrderItem.create({
      data: {
        tenant_id: tenant.tenantId,
        purchase_order_id: withPart.id,
        catalog_item_id: part.id,
        quantity: 1,
      },
    });
    const foreignVendor = await otherPrisma.vendor.create({
      data: {
        tenant_id: otherTenant.tenantId,
        name: 'Foreign %_ Vendor',
        email: `po-sort-foreign-${Date.now()}@example.com`,
        account_number: 'POF2',
      },
    });
    await otherPrisma.purchaseOrder.create({
      data: {
        tenant_id: otherTenant.tenantId,
        vendor_id: foreignVendor.id,
        order_number: 'OF-1007-MAH-FOREIGN-%_',
      },
    });

    const offset = (query: Record<string, string>) =>
      request(app.getHttpServer())
        .get(ORDERS)
        .query({ page: '1', pageSize: '50', ...query })
        .set('Authorization', bearer);
    const numbers = (body: { data: { order_number: string }[] }) =>
      body.data.map((row) => row.order_number).sort();

    const cases: Array<[Record<string, string>, string[]]> = [
      [{ search: 'OF-1007-MAH' }, ['WITH-PART']],
      [{ search: '%' }, ['PCT-%_1']],
      [{ search: '_' }, ['PCT-%_1']],
      [{ status: 'open' }, ['DRAFT-1', 'PCT-%_1', 'WITH-PART']],
    ];
    for (const [query, expected] of cases) {
      const blocks = await list(query).expect(200);
      expect(numbers(blocks.body)).toEqual(expected);
      for (const sortField of [
        'order_number',
        'createdAt',
        'vendor.name',
        'status',
        'expected_delivery_date',
        'total_amount',
      ]) {
        const page = await offset({ ...query, sortField }).expect(200);
        expect([sortField, numbers(page.body)]).toEqual([sortField, expected]);
        expect(page.body.meta.total).toBe(expected.length);
      }
    }

    const unknown = await offset({ sortField: 'expected_date' }).expect(400);
    expect(unknown.body.code).toBe('LIST_SORT_UNSUPPORTED');

    await otherPrisma.purchaseOrder.deleteMany({
      where: { tenant_id: otherTenant.tenantId },
    });
  });

  // Regression: a cursor from one search or filter served for another (cursor hash not bound to filters).
  it('binds the cursor to its search and filters', async () => {
    await seedOrders([{}, {}, {}]);
    const first = await list({ limit: '1', status: 'DRAFT' }).expect(200);
    expect(first.body.meta.hasNextPage).toBe(true);
    const cursor = first.body.meta.nextCursor as string;
    const rejected = await list({ limit: '1', status: 'SENT', cursor }).expect(
      400,
    );
    expect(rejected.body.code).toBe('LIST_CURSOR_INVALID');
  });

  // Regression: cursor list or count served without, or with a stale, Scope Context; offset mode unchanged.
  it('requires matching scope context and leaves offset mode unchanged', async () => {
    for (const call of [() => list({}, null), () => count({}, null)]) {
      const response = await call().expect(428);
      expect(response.body.code).toBe('CONTEXT_REQUIRED');
    }
    const [payload, signature] = scopeContext.split('.');
    const tampered = `${payload}.${signature.slice(1)}x`;
    for (const call of [() => list({}, tampered), () => count({}, tampered)]) {
      const response = await call().expect(412);
      expect(response.body.code).toBe('CONTEXT_MISMATCH');
    }

    await seedOrders([{ order_number: 'LEGACY-1' }]);
    const offset = await request(app.getHttpServer())
      .get(ORDERS)
      .query({ page: '1', pageSize: '10' })
      .set('Authorization', bearer)
      .expect(200);
    expect(offset.body.meta).toMatchObject({
      total: 1,
      page: 1,
      pageSize: 10,
      pageCount: 1,
    });
    expect(offset.body.meta.scopeContextDigest).toBeUndefined();
  });
});
