import { INestApplication } from '@nestjs/common';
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
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const ORDERS = '/api/purchase-orders';

type Row = { order_number: string; search_match?: string };
type Hit = {
  type: string;
  title: string;
  subtitle: string | null;
  fuzzy?: true;
};

/** AUT-3296: every word the service advisor or parts clerk has at hand finds the order. */
describe('Purchase order search (AUT-3296 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenant: TestTenantResult;
  let otherTenant: TestTenantResult;
  let bearer: string;
  let scopeContext: string;

  async function seed(target: TestTenantResult) {
    const tenantId = target.tenantId;
    const prisma = createTenantAwarePrisma(basePrisma, tenantId);
    const siteId = await resolveTestMainSiteId(prisma, tenantId);
    const vendor = await prisma.vendor.create({
      data: {
        tenant_id: tenantId,
        name: 'Mahle Parts',
        email: `mahle-${tenantId}@example.test`,
        account_number: 'VEND-MAH',
        own_customer_number: 'KD-77123',
      },
    });
    const other = await prisma.vendor.create({
      data: {
        tenant_id: tenantId,
        name: 'Hella Licht',
        email: `hella-${tenantId}@example.test`,
      },
    });
    const part = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: 'OF-1007-MAH',
        name: 'Oil Filter',
        cost_price: 10,
        retail_price: 20,
      },
    });
    const order = await prisma.purchaseOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        vendor_id: vendor.id,
        order_number: 'PO-2026-0002',
      },
    });
    await prisma.purchaseOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        vendor_id: other.id,
        order_number: 'PO-2026-0003',
      },
    });
    // One edit away from "Hella": shows for "Hella" only if similar hits were mixed in.
    const similar = await prisma.vendor.create({
      data: {
        tenant_id: tenantId,
        name: 'Helle Teile',
        email: `helle-${tenantId}@example.test`,
      },
    });
    await prisma.purchaseOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        vendor_id: similar.id,
        order_number: 'PO-2026-0004',
      },
    });
    const item = await prisma.purchaseOrderItem.create({
      data: {
        tenant_id: tenantId,
        purchase_order_id: order.id,
        catalog_item_id: part.id,
        quantity: 2,
      },
    });
    await prisma.purchaseReceipt.create({
      data: {
        tenant_id: tenantId,
        purchase_order_id: order.id,
        delivery_note_number: 'LS-4711',
        received_on: new Date(),
      },
    });
    const brand = await prisma.brand.create({
      data: {
        tenant_id: tenantId,
        name: 'aut3296-make',
        normalized_name: 'aut3296-make',
        isVehicleMake: true,
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'VW',
        model: 'Golf',
        year: 2020,
        make_brand_id: brand.id,
        plate: 'W-123UA',
      },
    });
    const job = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        order_number: 'WO-2026-0070',
        vehicle_id: vehicle.id,
      },
    });
    const task = await prisma.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: job.id,
        title: 'Service',
      },
    });
    const line = await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: task.id,
        type: 'PART',
        part_execution_status: 'PENDING_PICK',
        item_no: part.sku,
        description: part.name,
        quantity: 2,
        unit_price: 20,
        catalog_item_id: part.id,
      },
    });
    await prisma.partsReservation.create({
      data: {
        tenant_id: tenantId,
        workshop_task_line_item_id: line.id,
        purchase_order_item_id: item.id,
        quantity: 2,
        kind: 'REQUISITION',
      },
    });
  }

  beforeAll(async () => {
    stubFirebaseAdminAuthForCustomClaimsE2e();
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'po-search');
    otherTenant = await createTestTenant(basePrisma, 'po-search-other');
    await seed(tenant);
    await seed(otherTenant);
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
    await cleanupTestTenantGraph(basePrisma, otherTenant.tenantId);
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  const get = (path: string, query: Record<string, string>) =>
    request(app.getHttpServer())
      .get(path)
      .query(query)
      .set('Authorization', bearer)
      .set(SCOPE_CONTEXT_HEADER, scopeContext)
      .expect(200);

  const cursorRows = async (search: string): Promise<Row[]> =>
    (await get(ORDERS, { pagination: 'cursor', search })).body.data as Row[];

  const palette = async (q: string): Promise<Hit[]> =>
    (
      (await get('/api/search', { q })).body.groups as Array<{
        type: string;
        results: Hit[];
      }>
    ).find((group) => group.type === 'purchase_order')?.results ?? [];

  const words: Array<[string, string | undefined]> = [
    ['W-123UA', 'W-123UA'],
    ['WO-2026-0070', 'WO-2026-0070'],
    ['LS-4711', 'LS-4711'],
    ['Oil Filter', 'Oil Filter'],
    ['VEND-MAH', 'VEND-MAH'],
    ['KD-77123', 'KD-77123'],
    ['Mahel', undefined],
    ['Parts Mahle', undefined],
    ['PO 2026 0002', undefined],
    ['PO20260002', undefined],
    ['OF1007MAH', 'OF-1007-MAH'],
  ];

  it.each(words)(
    'WHEN "%s" is searched THEN list, count and Strg+K find the order and say why (%s)',
    async (search, match) => {
      const rows = await cursorRows(search);
      expect(rows.map((row) => row.order_number)).toEqual(['PO-2026-0002']);
      expect(rows[0].search_match).toBe(match);

      const count = await get(`${ORDERS}/capped-count`, { search });
      expect(count.body.count).toBe(1);

      const hits = await palette(search);
      expect(hits.map((hit) => hit.title)).toEqual(['PO-2026-0002']);
      expect(hits[0].subtitle).toBe(
        match ? `Mahle Parts · ${match}` : 'Mahle Parts',
      );
      expect(hits[0].fuzzy).toBe(search === 'Mahel' ? true : undefined);
    },
  );

  it('WHEN the offset list is sorted by supplier or value THEN the same rules apply', async () => {
    for (const sortField of ['vendor.name', 'total_amount']) {
      const res = await get(ORDERS, { search: 'ls 4711', sortField });
      expect(res.body.meta.total).toBe(1);
      expect((res.body.data as Row[])[0]).toMatchObject({
        order_number: 'PO-2026-0002',
        search_match: 'LS-4711',
      });
    }
  });

  it('WHEN nothing matches THEN list and Strg+K stay empty', async () => {
    expect(await cursorRows('LS-9999')).toEqual([]);
    expect(await palette('LS-9999')).toEqual([]);
  });

  it.each([
    ['Hella', 'PO-2026-0003'],
    ['Helle', 'PO-2026-0004'],
  ])(
    'WHEN "%s" is one edit from another supplier THEN only the literal hit shows',
    async (search, orderNumber) => {
      const rows = await cursorRows(search);
      expect(rows.map((row) => row.order_number)).toEqual([orderNumber]);
      const hits = await palette(search);
      expect(hits.map((hit) => hit.title)).toEqual([orderNumber]);
    },
  );

  it('WHEN the receipt is reversed THEN its delivery note no longer finds the order', async () => {
    await createTenantAwarePrisma(
      basePrisma,
      tenant.tenantId,
    ).purchaseReceipt.updateMany({
      where: {
        tenant_id: tenant.tenantId,
        delivery_note_number: 'LS-4711',
      },
      data: { reversed_at: new Date() },
    });
    expect(await cursorRows('LS-4711')).toEqual([]);
  });
});
