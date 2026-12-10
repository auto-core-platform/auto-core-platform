import { jest } from '@jest/globals';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { decodeListCursor } from '../src/common/list-cursor/list-cursor.codec.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './helpers/firebase-auth-e2e-mocks.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const NOTES = '/api/credit-notes';
const COUNT = '/api/credit-notes/capped-count';

describe('Credit notes cursor list (AUT-960 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let siteId: string;
  let otherSiteId: string;
  let legalEntityId: string;
  let invoiceId: string;
  let bearer: string;
  let scopeContext: string;
  let scopeContextDigest: string;
  let noteSeq = 0;
  const originalTz = process.env.TZ;

  beforeAll(async () => {
    // Scenario 1 runs under a non-UTC runtime (Node re-reads TZ when it is assigned).
    process.env.TZ = 'Pacific/Auckland';
    stubFirebaseAdminAuthForCustomClaimsE2e();
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'cn-cursor');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    const mainSite = await prisma.site.findFirstOrThrow({
      where: { id: siteId, tenant_id: tenant.tenantId },
      select: { legal_entity_id: true },
    });
    legalEntityId = mainSite.legal_entity_id;
    otherSiteId = (
      await prisma.site.create({
        data: {
          tenant_id: tenant.tenantId,
          legal_entity_id: legalEntityId,
          code: 'BRANCH-2',
          name: 'Branch 2',
          is_active: true,
        },
      })
    ).id;
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Erika',
        last_name: 'Meier',
        email: 'erika.meier@example.com',
        phone: '+43123456',
        type: 'PRIVATE',
      },
    });
    invoiceId = (
      await prisma.invoice.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: siteId,
          legal_entity_id: legalEntityId,
          customer_id: customer.id,
          invoice_number: 'RE-CN-CURSOR-1',
          status: 'FINALIZED',
          date: new Date(),
          due_date: new Date(),
          total_net: '100.00',
          total_tax: '20.00',
          total_gross: '120.00',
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
    await prisma.creditNote.deleteMany({
      where: { tenant_id: tenant.tenantId },
    });
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
    await prisma.creditNote.deleteMany({
      where: { tenant_id: tenant.tenantId },
    });
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  async function seedNotes(
    rows: Array<{
      createdAt?: Date;
      date?: Date;
      reason?: string;
      site_id?: string;
      status?: 'DRAFT' | 'VOID';
    }>,
  ) {
    await prisma.creditNote.createMany({
      data: rows.map((row) => ({
        tenant_id: tenant.tenantId,
        site_id: row.site_id ?? siteId,
        legal_entity_id: legalEntityId,
        original_invoice_id: invoiceId,
        date: row.date ?? new Date(Date.UTC(2026, 0, 1)),
        reason: row.reason ?? `Reason ${++noteSeq}`,
        ...(row.status ? { status: row.status } : {}),
        ...(row.createdAt ? { createdAt: row.createdAt } : {}),
      })),
    });
  }

  function list(
    query: Record<string, string>,
    context: string | null = scopeContext,
  ) {
    const req = request(app.getHttpServer())
      .get(NOTES)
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
      const ids = (page.body.data as { id: string }[]).map((row) => row.id);
      seen.push(...ids);
      cursor = page.body.meta.nextCursor ?? undefined;
      if (cursor) cursors.push(cursor);
    } while (cursor);
    return { seen, cursors };
  }

  // Regression: a local-time or second-precision cursor value skips or repeats rows that share a timestamp.
  it('creditNotes_static_timestamp_roundtrip', async () => {
    const tiedLate = new Date(Date.UTC(2026, 2, 29, 0, 30, 0, 120));
    const tiedEarly = new Date(Date.UTC(2026, 2, 28, 23, 59, 59, 999));
    const tiedDay = new Date(Date.UTC(2026, 2, 29));
    await seedNotes([
      { createdAt: tiedLate, date: tiedDay },
      { createdAt: tiedLate, date: tiedDay },
      { createdAt: tiedLate, date: tiedDay },
      { createdAt: tiedEarly, date: new Date(Date.UTC(2026, 2, 28)) },
      { createdAt: tiedEarly, date: new Date(Date.UTC(2026, 2, 28)) },
      { createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 0, 1)) },
      { createdAt: new Date(Date.UTC(2026, 5, 1, 12)) },
    ]);
    const stored = await prisma.creditNote.findMany({
      where: { tenant_id: tenant.tenantId },
      select: { id: true, createdAt: true, date: true },
    });
    const byTuple = (field: 'createdAt' | 'date', direction: 1 | -1) =>
      [...stored]
        .sort(
          (a, b) =>
            direction * (a[field].getTime() - b[field].getTime()) ||
            direction * (a.id < b.id ? -1 : 1),
        )
        .map((row) => row.id);
    const createdAtById = new Map(
      stored.map((row) => [row.id, row.createdAt.toISOString()]),
    );

    // Default (no sort) is createdAt DESC, id DESC.
    const defaultPage = await list({ limit: '2' }).expect(200);
    expect(defaultPage.body.meta).toMatchObject({
      hasNextPage: true,
      limit: 2,
      scopeContextDigest,
    });
    expect(
      (defaultPage.body.data as { id: string }[]).map((r) => r.id),
    ).toEqual(byTuple('createdAt', -1).slice(0, 2));

    for (const [sortField, sortDirection, expected] of [
      ['createdAt', 'desc', byTuple('createdAt', -1)],
      ['createdAt', 'asc', byTuple('createdAt', 1)],
      ['date', 'desc', byTuple('date', -1)],
      ['date', 'asc', byTuple('date', 1)],
    ] as const) {
      const { seen, cursors } = await pageAll({
        sortField,
        sortDirection,
        limit: '2',
      });
      expect(seen).toEqual(expected);
      if (sortField === 'createdAt') {
        const decoded = decodeListCursor(cursors[0]);
        expect(decoded?.sv).toBe(createdAtById.get(decoded!.id));
      }
    }
  });

  // Regression: an uncapped or off-by-one probe reports 1000 as capped or 1001 as exact.
  it('creditNotes_exact_count_boundary', async () => {
    const base = Date.UTC(2026, 0, 1);
    await seedNotes(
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

    await seedNotes([{ createdAt: new Date(base + 5000) }]);
    const capped = await count().expect(200);
    expect(capped.body).toMatchObject({
      count: 1000,
      isCapped: true,
      scopeContextDigest,
    });
  });

  // Regression: the new count route or cursor mode bypassing `credit_note.read`.
  // Regression: the cursor path and offset list disagreeing on roles (ACCOUNTING reads per the operation table), or bypassing `credit_note.read`.
  it.each([
    ['TECH', 403],
    ['ACCOUNTING', 200],
  ] as const)('list and count for %s answer %i', async (role, status) => {
    // Members hold an active site, so the Scope Context snapshot passes and only the role gate can refuse.
    const firebaseUid = `cn-${role.toLowerCase()}-${tenant.tenantId}`;
    const user = await prisma.user.create({
      data: {
        firebaseUid,
        email: `${firebaseUid}@example.com`,
        active_site_id: siteId,
        active_tenant_id: tenant.tenantId,
      },
    });
    await prisma.tenantMember.create({
      data: {
        tenant_id: tenant.tenantId,
        user_id: user.id,
        role,
        is_active: true,
      },
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenant.tenantId,
        user_id: user.id,
        site_id: siteId,
        is_active: true,
      },
    });
    const memberBearer = `Bearer ${createTestAuthToken(
      app.get(AuthService),
      tenant,
      {
        sub: firebaseUid,
        email: user.email,
        role,
        auth_time: 1_700_000_000,
      },
    )}`;
    const memberContext = (
      await request(app.getHttpServer())
        .post('/api/auth/scope-context')
        .set('Authorization', memberBearer)
        .expect(200)
    ).body.scopeContext as string;
    await request(app.getHttpServer())
      .get(NOTES)
      .set('Authorization', memberBearer)
      .expect(status);
    await request(app.getHttpServer())
      .get(NOTES)
      .query({ pagination: 'cursor' })
      .set('Authorization', memberBearer)
      .set(SCOPE_CONTEXT_HEADER, memberContext)
      .expect(status);
    await request(app.getHttpServer())
      .get(COUNT)
      .set('Authorization', memberBearer)
      .set(SCOPE_CONTEXT_HEADER, memberContext)
      .expect(status);
  });

  // Regression: another site's credit notes visible in list or count (visibility widened).
  it('never lists or counts another site', async () => {
    await seedNotes([
      { reason: 'Match here', site_id: siteId },
      { reason: 'Match elsewhere', site_id: otherSiteId },
    ]);
    const page = await list({ search: 'Match' }).expect(200);
    expect(
      (page.body.data as { reason: string }[]).map((row) => row.reason),
    ).toEqual(['Match here']);
    const counted = await count({ search: 'Match' }).expect(200);
    expect(counted.body).toMatchObject({ count: 1, isCapped: false });
  });

  // AUT-1341: search finds a note by the original invoice number and the invoice customer's name; list and count agree.
  it.each(['re-cn-cursor-1', 'Meier', 'erika meier', 'meier erika'])(
    'finds the note by invoice number or customer name "%s" in list and count',
    async (search) => {
      await seedNotes([{ reason: 'Unrelated reason' }]);
      const page = await list({ search }).expect(200);
      const rows = page.body.data as {
        customerName: string;
        originalInvoiceNumber: string;
      }[];
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        customerName: 'Erika Meier',
        originalInvoiceNumber: 'RE-CN-CURSOR-1',
      });
      const counted = await count({ search }).expect(200);
      expect(counted.body).toMatchObject({ count: 1, isCapped: false });
    },
  );

  it('does not match a search that hits neither the invoice nor the customer', async () => {
    await seedNotes([{ reason: 'Unrelated reason' }]);
    const page = await list({ search: 'Nobody-Here' }).expect(200);
    expect(page.body.data).toEqual([]);
    const counted = await count({ search: 'Nobody-Here' }).expect(200);
    expect(counted.body).toMatchObject({ count: 0 });
  });

  it('filters list and count by status, in this site only, and binds the cursor to it', async () => {
    await seedNotes([
      { reason: 'Zq draft 1', status: 'DRAFT' },
      { reason: 'Zq draft 2', status: 'DRAFT' },
      { reason: 'Zq void', status: 'VOID' },
      { reason: 'Zq draft elsewhere', status: 'DRAFT', site_id: otherSiteId },
    ]);
    const drafts = await list({ status: 'DRAFT', search: 'Zq ' }).expect(200);
    expect(
      (drafts.body.data as { reason: string }[])
        .map((row) => row.reason)
        .sort(),
    ).toEqual(['Zq draft 1', 'Zq draft 2']);
    const counted = await count({ status: 'DRAFT', search: 'Zq ' }).expect(200);
    expect(counted.body).toMatchObject({ count: 2, isCapped: false });
    const voided = await count({ status: 'VOID', search: 'Zq ' }).expect(200);
    expect(voided.body).toMatchObject({ count: 1 });
    await list({ status: 'BOGUS' }).expect(400);
    const first = await list({ limit: '1', status: 'DRAFT' }).expect(200);
    const cursor = first.body.meta.nextCursor as string;
    const otherStatus = await list({
      limit: '1',
      status: 'VOID',
      cursor,
    }).expect(400);
    expect(otherStatus.body.code).toBe('LIST_CURSOR_INVALID');
  });

  // Regression: a cursor from another filter or sort chain accepted, or offset params mixed into a chain.
  it('binds the cursor to filters and sort and forbids page', async () => {
    await seedNotes([{}, {}, {}]);
    const first = await list({ limit: '1' }).expect(200);
    const cursor = first.body.meta.nextCursor as string;
    const otherFilter = await list({ limit: '1', search: 'x', cursor }).expect(
      400,
    );
    expect(otherFilter.body.code).toBe('LIST_CURSOR_INVALID');
    const otherSort = await list({
      limit: '1',
      sortField: 'date',
      cursor,
    }).expect(400);
    expect(otherSort.body.code).toBe('LIST_CURSOR_INVALID');
    const forbidden = await list({ page: '2' }).expect(400);
    expect(forbidden.body.code).toBe('LIST_CURSOR_PARAM_FORBIDDEN');
    const badSort = await list({ sortField: 'credit_number' }).expect(400);
    expect(badSort.body.code).toBe('LIST_CURSOR_SORT_UNSUPPORTED');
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

    await seedNotes([{ reason: 'Legacy offset' }]);
    const offset = await request(app.getHttpServer())
      .get(NOTES)
      .set('Authorization', bearer)
      .expect(200);
    expect(offset.body.meta).toMatchObject({
      total: 1,
      page: 1,
      pageSize: 25,
      pageCount: 1,
    });
    expect(offset.body.meta.scopeContextDigest).toBeUndefined();
    expect(offset.body.data[0].reason).toBe('Legacy offset');
  });
});
