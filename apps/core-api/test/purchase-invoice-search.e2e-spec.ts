import { INestApplication } from '@nestjs/common';
import { PurchaseInvoiceStatus } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './helpers/firebase-auth-e2e-mocks.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const BILLS = '/api/purchase-invoices';

describe('Incoming bill search (AUT-3272 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  const tenants: TestTenantResult[] = [];
  let bearer: string;
  let scopeContext: string;
  let billId: string;

  /** The same bill, order and line in one tenant; a second bill without any of the searched values. */
  async function seed(tenant: TestTenantResult) {
    const prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    const tenant_id = tenant.tenantId;
    const vendor = await prisma.vendor.create({
      data: { tenant_id, name: 'Hella Parts', account_number: 'S1' },
    });
    const other = await prisma.vendor.create({
      data: { tenant_id, name: 'Other Supplier', account_number: 'S2' },
    });
    const item = await prisma.catalogItem.create({
      data: {
        tenant_id,
        sku: 'BRK-1',
        name: 'Brake disc',
        cost_price: 10,
        retail_price: 20,
      },
    });
    const order = await prisma.purchaseOrder.create({
      data: { tenant_id, vendor_id: vendor.id, order_number: 'PO-2026-0008' },
    });
    const orderItem = await prisma.purchaseOrderItem.create({
      data: {
        tenant_id,
        purchase_order_id: order.id,
        catalog_item_id: item.id,
        quantity: 2,
      },
    });
    const bill = await prisma.purchaseInvoice.create({
      data: {
        tenant_id,
        vendor_id: vendor.id,
        vendor_invoice_number: 'BO-4711',
        invoice_number: 'ER-2026-0003',
        status: PurchaseInvoiceStatus.POSTED,
        invoice_date: new Date('2026-12-20T00:00:00.000Z'),
        due_date: new Date('2027-01-19T00:00:00.000Z'),
        total_amount: 412.8,
        lines: {
          create: {
            tenant_id,
            purchase_order_item_id: orderItem.id,
            description: 'Bremsscheibe belueftet vorne',
            quantity: 2,
            unit_price: 172,
            line_total: 344,
          },
        },
      },
    });
    await prisma.purchaseInvoice.create({
      data: {
        tenant_id,
        vendor_id: other.id,
        vendor_invoice_number: 'ZZ-9',
        invoice_date: new Date('2026-11-01T00:00:00.000Z'),
        due_date: new Date('2026-12-01T00:00:00.000Z'),
        total_amount: 99,
      },
    });
    return bill.id;
  }

  beforeAll(async () => {
    stubFirebaseAdminAuthForCustomClaimsE2e();
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    tenants.push(await createTestTenant(basePrisma, 'pi-search'));
    tenants.push(await createTestTenant(basePrisma, 'pi-search-other'));
    billId = await seed(tenants[0]);
    await seed(tenants[1]);
    bearer = `Bearer ${createTestAuthToken(app.get(AuthService), tenants[0], {
      auth_time: 1_700_000_000,
    })}`;
    const handshake = await request(app.getHttpServer())
      .post('/api/auth/scope-context')
      .set('Authorization', bearer)
      .expect(200);
    scopeContext = handshake.body.scopeContext as string;
  });

  afterAll(async () => {
    for (const tenant of tenants) {
      await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  const get = (path: string, query: Record<string, string>) =>
    request(app.getHttpServer())
      .get(path)
      .query(query)
      .set('Authorization', bearer)
      .set(SCOPE_CONTEXT_HEADER, scopeContext);

  const ids = (body: { data: { id: string }[] }) =>
    body.data.map((row) => row.id);

  it.each([
    'PO-2026-0008',
    'po20260008',
    'BO4711',
    'BO-4711',
    'ER20260003',
    'parts hella',
    'Hella Parts',
    '20.12.2026',
    '2026-12-20',
    'Bremsscheibe',
    'scheibe vorne',
    '412,80',
    'hella BO4711 412,80',
  ])(
    'WHEN the search is "%s" THEN list, count, CSV pages and summary return the bill of this tenant only',
    async (search) => {
      // Scroll list (cursor) and its count.
      const scrolled = await get(BILLS, {
        pagination: 'cursor',
        search,
      }).expect(200);
      expect(ids(scrolled.body)).toEqual([billId]);
      const counted = await get(`${BILLS}/capped-count`, { search }).expect(
        200,
      );
      expect(counted.body.count).toBe(1);
      // Offset pages: the CSV export of a sorted list reads these.
      const paged = await get(BILLS, {
        search,
        sortBy: 'total_amount',
        page: '1',
        pageSize: '100',
      }).expect(200);
      expect(ids(paged.body)).toEqual([billId]);
      expect(paged.body.meta.total).toBe(1);
      const summary = await get(`${BILLS}/summary`, { search }).expect(200);
      expect(summary.body.open.count).toBe(1);
    },
  );

  it.each([
    'PO-2026-0009',
    'BO4712',
    'hella ZZ9',
    '21.12.2026',
    'Kupplung',
    '%',
  ])(
    'WHEN the search is "%s" THEN the list is empty and the count is zero',
    async (search) => {
      const scrolled = await get(BILLS, {
        pagination: 'cursor',
        search,
      }).expect(200);
      expect(ids(scrolled.body)).toEqual([]);
      const counted = await get(`${BILLS}/capped-count`, { search }).expect(
        200,
      );
      expect(counted.body.count).toBe(0);
    },
  );

  it('WHEN a search is combined with a status filter THEN both apply', async () => {
    const posted = await get(BILLS, {
      pagination: 'cursor',
      search: 'BO4711',
      status: PurchaseInvoiceStatus.POSTED,
    }).expect(200);
    expect(ids(posted.body)).toEqual([billId]);
    const drafts = await get(BILLS, {
      pagination: 'cursor',
      search: 'BO4711',
      status: PurchaseInvoiceStatus.DRAFT,
    }).expect(200);
    expect(ids(drafts.body)).toEqual([]);
  });

  it('WHEN the search is blank THEN all bills of this tenant are listed', async () => {
    const res = await get(BILLS, {
      pagination: 'cursor',
      search: '   ',
    }).expect(200);
    expect(ids(res.body)).toHaveLength(2);
  });

  it('WHEN the tenant has 10,000 bills THEN each search answers under 300 ms', async () => {
    const tenant_id = tenants[0].tenantId;
    const prisma = createTenantAwarePrisma(basePrisma, tenant_id);
    const { vendor_id } = await prisma.purchaseInvoice.findFirstOrThrow({
      where: { tenant_id, vendor_invoice_number: 'ZZ-9' },
      select: { vendor_id: true },
    });
    const rows = Array.from({ length: 10_000 }, (_, index) => ({
      id: `${tenant_id}-bulk-${index}`,
      tenant_id,
      vendor_id,
      vendor_invoice_number: `BULK-${String(index).padStart(5, '0')}`,
      invoice_date: new Date('2026-03-01T00:00:00.000Z'),
      due_date: new Date('2026-04-01T00:00:00.000Z'),
      total_amount: 10,
    }));
    await prisma.purchaseInvoice.createMany({ data: rows });
    await prisma.purchaseInvoiceLine.createMany({
      data: rows.map((row) => ({
        tenant_id,
        purchase_invoice_id: row.id,
        description: `Filter ${row.vendor_invoice_number}`,
        quantity: 1,
        unit_price: 10,
        line_total: 10,
      })),
    });
    await basePrisma.$executeRawUnsafe(
      'ANALYZE "purchase_invoices", "purchase_invoice_lines"',
    );

    for (const search of [
      'BO4711',
      'PO-2026-0008',
      'parts hella',
      'Bremsscheibe',
      '20.12.2026',
      'hella BO4711 412,80',
    ]) {
      const durations: number[] = [];
      // Best of three: one slow request on a busy runner says nothing about the query.
      for (let run = 0; run < 3; run += 1) {
        const started = performance.now();
        const res = await get(BILLS, { pagination: 'cursor', search }).expect(
          200,
        );
        durations.push(performance.now() - started);
        expect(ids(res.body)).toEqual([billId]);
      }
      process.stdout.write(
        `10k search "${search}": ${durations.map(Math.round).join(', ')} ms\n`,
      );
      expect(Math.min(...durations)).toBeLessThan(300);
    }
  }, 120_000);
});
