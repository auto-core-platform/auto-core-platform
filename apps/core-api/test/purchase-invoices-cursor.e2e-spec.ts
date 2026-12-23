import { jest } from '@jest/globals';
import { INestApplication } from '@nestjs/common';
import { PurchaseInvoiceStatus } from '@prisma/client';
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
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const BILLS = '/api/purchase-invoices';
const COUNT = '/api/purchase-invoices/capped-count';

describe('Purchase invoices cursor list (AUT-960 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let otherTenant: TestTenantResult;
  let vendorId: string;
  let otherVendorId: string;
  let bearer: string;
  let scopeContext: string;
  let scopeContextDigest: string;
  let billSeq = 0;
  const originalTz = process.env.TZ;

  beforeAll(async () => {
    // Scenario 2 runs under a non-UTC runtime (Node re-reads TZ when it is assigned).
    process.env.TZ = 'Pacific/Auckland';
    stubFirebaseAdminAuthForCustomClaimsE2e();
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'pi-cursor');
    otherTenant = await createTestTenant(basePrisma, 'pi-cursor-other');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    vendorId = (
      await prisma.vendor.create({
        data: {
          tenant_id: tenant.tenantId,
          name: 'Cursor Vendor',
          email: `pi-cursor-${Date.now()}@example.com`,
          account_number: 'PIC1',
        },
      })
    ).id;
    otherVendorId = (
      await prisma.vendor.create({
        data: {
          tenant_id: tenant.tenantId,
          name: 'Second Vendor',
          email: `pi-cursor-2-${Date.now()}@example.com`,
          account_number: 'PIC2',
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
    await prisma.purchaseInvoice.deleteMany({
      where: { tenant_id: tenant.tenantId },
    });
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
    await prisma.purchaseInvoice.deleteMany({
      where: { tenant_id: tenant.tenantId },
    });
    await cleanupTestTenantGraph(prisma, otherTenant.tenantId);
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  async function seedBills(
    rows: Array<{
      createdAt?: Date;
      due_date?: Date;
      invoice_date?: Date;
      status?: PurchaseInvoiceStatus;
      total_amount?: number;
      vendor_id?: string;
      vendor_invoice_number?: string;
    }>,
  ) {
    await prisma.purchaseInvoice.createMany({
      data: rows.map((row) => ({
        tenant_id: tenant.tenantId,
        vendor_id: row.vendor_id ?? vendorId,
        vendor_invoice_number:
          row.vendor_invoice_number ?? `VINV-CUR-${++billSeq}`,
        status: row.status ?? PurchaseInvoiceStatus.DRAFT,
        invoice_date: row.invoice_date ?? new Date(Date.UTC(2026, 0, 1)),
        due_date: row.due_date ?? new Date(Date.UTC(2026, 1, 1)),
        total_amount: row.total_amount ?? 100,
        ...(row.createdAt ? { createdAt: row.createdAt } : {}),
      })),
    });
  }

  function list(
    query: Record<string, string>,
    context: string | null = scopeContext,
  ) {
    const req = request(app.getHttpServer())
      .get(BILLS)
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
  it('purchaseInvoices_static_timestamp_roundtrip', async () => {
    const tiedLate = new Date(Date.UTC(2026, 2, 29, 0, 30, 0, 120));
    const tiedEarly = new Date(Date.UTC(2026, 2, 28, 23, 59, 59, 999));
    await seedBills([
      { due_date: tiedLate, createdAt: tiedLate },
      { due_date: tiedLate, createdAt: tiedLate },
      { due_date: tiedLate, createdAt: tiedLate },
      { due_date: tiedEarly, createdAt: tiedEarly },
      { due_date: tiedEarly, createdAt: tiedEarly },
      { due_date: new Date(Date.UTC(2026, 0, 1, 0, 0, 0, 1)) },
      { due_date: new Date(Date.UTC(2026, 5, 1, 12)) },
    ]);
    const stored = await prisma.purchaseInvoice.findMany({
      where: { tenant_id: tenant.tenantId },
      select: { id: true, due_date: true, createdAt: true },
    });
    const byTuple = (field: 'due_date' | 'createdAt', direction: 1 | -1) =>
      [...stored]
        .sort(
          (a, b) =>
            direction * (a[field].getTime() - b[field].getTime()) ||
            direction * (a.id < b.id ? -1 : 1),
        )
        .map((row) => row.id);
    const dueById = new Map(
      stored.map((row) => [row.id, row.due_date.toISOString()]),
    );

    // Default (no sort) is due_date ASC, id ASC (the offset default).
    const defaultPage = await list({ limit: '2' }).expect(200);
    expect(defaultPage.body.meta).toMatchObject({
      hasNextPage: true,
      limit: 2,
      scopeContextDigest,
    });
    expect(
      (defaultPage.body.data as { id: string }[]).map((r) => r.id),
    ).toEqual(byTuple('due_date', 1).slice(0, 2));

    for (const [sortField, sortDirection, expected] of [
      ['due_date', 'asc', byTuple('due_date', 1)],
      ['due_date', 'desc', byTuple('due_date', -1)],
      ['createdAt', 'asc', byTuple('createdAt', 1)],
      ['createdAt', 'desc', byTuple('createdAt', -1)],
    ] as const) {
      const { seen, cursors } = await pageAll({
        sortField,
        sortDirection,
        limit: '2',
      });
      expect(seen).toEqual(expected);
      if (sortField === 'due_date') {
        const decoded = decodeListCursor(cursors[0]);
        expect(decoded?.sv).toBe(dueById.get(decoded!.id));
      }
    }
  });

  // Regression (AUT-3254): the offset list must order by vendor name, total and status over all pages.
  it('WHEN the offset list is sorted by vendor, total or status THEN the order holds across pages', async () => {
    const amounts = [300, 120, 763.2, 90, 1000, 120, 5];
    const statuses = [
      PurchaseInvoiceStatus.POSTED,
      PurchaseInvoiceStatus.DRAFT,
      PurchaseInvoiceStatus.PAID,
    ];
    await seedBills(
      amounts.map((total_amount, index) => ({
        total_amount,
        status: statuses[index % statuses.length],
        vendor_id: index % 2 ? otherVendorId : vendorId,
        vendor_invoice_number: `ER-SORT-${index}`,
      })),
    );
    type Row = {
      id: string;
      status: PurchaseInvoiceStatus;
      total_amount: string;
      vendor: { name: string };
    };
    async function allPages(query: Record<string, string>) {
      const rows: Row[] = [];
      for (const page of ['1', '2', '3', '4']) {
        const res = await request(app.getHttpServer())
          .get(BILLS)
          .query({ ...query, page, pageSize: '2' })
          .set('Authorization', bearer)
          .expect(200);
        rows.push(...(res.body.data as Row[]));
      }
      expect(new Set(rows.map((row) => row.id)).size).toBe(amounts.length);
      return rows;
    }
    const byStatus: PurchaseInvoiceStatus[] = [
      PurchaseInvoiceStatus.DRAFT,
      PurchaseInvoiceStatus.POSTED,
      PurchaseInvoiceStatus.PAID,
    ];
    const sorts: Array<[string, (row: Row) => number | string]> = [
      ['total_amount', (row) => Number(row.total_amount)],
      ['vendor.name', (row) => row.vendor.name],
      ['status', (row) => byStatus.indexOf(row.status)],
    ];

    for (const [sortBy, value] of sorts) {
      for (const order of ['asc', 'desc']) {
        const values = (await allPages({ sortBy, order })).map(value);
        const ascending = [...values].sort((a, b) =>
          a < b ? -1 : a > b ? 1 : 0,
        );
        expect(values).toEqual(
          order === 'asc' ? ascending : [...ascending].reverse(),
        );
      }
    }

    const filtered = await allPages({
      sortBy: 'total_amount',
      order: 'desc',
      search: 'ER-SORT',
    });
    expect(filtered.map((row) => Number(row.total_amount))).toEqual(
      [...amounts].sort((a, b) => b - a),
    );
  });

  // Regression: an uncapped or off-by-one probe reports 1000 as capped or 1001 as exact.
  it('purchaseInvoices_exact_count_boundary', async () => {
    const base = Date.UTC(2026, 0, 1);
    await seedBills(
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

    await seedBills([{ createdAt: new Date(base + 5000) }]);
    const capped = await count().expect(200);
    expect(capped.body).toMatchObject({
      count: 1000,
      isCapped: true,
      scopeContextDigest,
    });
  });

  // Regression: the new count route or cursor mode bypassing `purchase.invoice.read`.
  it('403 list and count', async () => {
    const techBearer = await createMemberBearer(
      basePrisma,
      app.get(AuthService),
      tenant,
      'TECH',
    );
    await request(app.getHttpServer())
      .get(BILLS)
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

  // Regression: another tenant's incoming bills visible in list or count (visibility widened).
  it('never lists or counts another tenant', async () => {
    const otherPrisma = createTenantAwarePrisma(
      basePrisma,
      otherTenant.tenantId,
    );
    const foreignVendor = await otherPrisma.vendor.create({
      data: {
        tenant_id: otherTenant.tenantId,
        name: 'Foreign Vendor',
        email: `pi-foreign-${Date.now()}@example.com`,
        account_number: 'PIF1',
      },
    });
    await otherPrisma.purchaseInvoice.create({
      data: {
        tenant_id: otherTenant.tenantId,
        vendor_id: foreignVendor.id,
        vendor_invoice_number: 'FOREIGN-1',
        invoice_date: new Date(Date.UTC(2026, 0, 1)),
        due_date: new Date(Date.UTC(2026, 1, 1)),
        total_amount: 5,
      },
    });
    await seedBills([{ vendor_invoice_number: 'OWN-1' }]);
    const page = await list({}).expect(200);
    expect(
      (page.body.data as { vendor_invoice_number: string }[]).map(
        (row) => row.vendor_invoice_number,
      ),
    ).toEqual(['OWN-1']);
    const counted = await count().expect(200);
    expect(counted.body).toMatchObject({ count: 1, isCapped: false });
    await otherPrisma.purchaseInvoice.deleteMany({
      where: { tenant_id: otherTenant.tenantId },
    });
  });

  // Regression: a missing active site served the list, or filters were ignored in cursor mode and count.
  it('applies vendor and status filters, rejects bad input and a missing active site', async () => {
    await seedBills([
      {
        vendor_invoice_number: 'MATCH-1',
        status: PurchaseInvoiceStatus.POSTED,
      },
      {
        vendor_invoice_number: 'OTHER-VENDOR',
        vendor_id: otherVendorId,
        status: PurchaseInvoiceStatus.POSTED,
      },
      {
        vendor_invoice_number: 'OTHER-STATUS',
        status: PurchaseInvoiceStatus.DRAFT,
      },
    ]);
    const query = { vendorId, status: 'POSTED' };
    const page = await list(query).expect(200);
    expect(
      (page.body.data as { vendor_invoice_number: string }[]).map(
        (row) => row.vendor_invoice_number,
      ),
    ).toEqual(['MATCH-1']);
    const counted = await count(query).expect(200);
    expect(counted.body).toMatchObject({ count: 1, isCapped: false });

    expect((await list({ status: 'NOPE' }).expect(400)).body.code).toBe(
      'LIST_STATUS_INVALID',
    );
    expect((await count({ status: 'NOPE' }).expect(400)).body.code).toBe(
      'LIST_STATUS_INVALID',
    );
    expect((await list({ sortField: 'status' }).expect(400)).body.code).toBe(
      'LIST_CURSOR_SORT_UNSUPPORTED',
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

    await seedBills([{ vendor_invoice_number: 'LEGACY-1' }]);
    const offset = await request(app.getHttpServer())
      .get(BILLS)
      .set('Authorization', bearer)
      .expect(200);
    expect(offset.body.meta).toMatchObject({
      total: 1,
      page: 1,
      pageSize: 50,
      pageCount: 1,
    });
    expect(offset.body.meta.scopeContextDigest).toBeUndefined();
  });
});
