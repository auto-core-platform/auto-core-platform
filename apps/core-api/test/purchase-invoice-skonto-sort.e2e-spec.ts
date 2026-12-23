import { INestApplication } from '@nestjs/common';
import { PurchaseInvoiceStatus } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { viennaIsoDay } from '../src/vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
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

describe('Purchase invoices sorted by Skonto deadline (AUT-2766 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  const tenants: TestTenantResult[] = [];
  let bearer: string;

  const day = (offset: number) =>
    new Date(
      Date.parse(`${viennaIsoDay(new Date())}T00:00:00.000Z`) +
        offset * 86_400_000,
    );

  async function seed(slug: string, bills: Record<string, number | null>) {
    const tenant = await createTestTenant(basePrisma, slug);
    tenants.push(tenant);
    const prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    const vendor = await prisma.vendor.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Skonto Vendor',
        email: `${slug}-${Date.now()}@example.com`,
        account_number: 'SKO1',
      },
    });
    await prisma.purchaseInvoice.createMany({
      data: Object.entries(bills).map(([number, offset]) => ({
        tenant_id: tenant.tenantId,
        vendor_id: vendor.id,
        vendor_invoice_number: number,
        status: PurchaseInvoiceStatus.POSTED,
        invoice_date: day(-60),
        due_date: day(30),
        total_amount: 3000,
        skonto_percent: offset === null ? null : 2,
        skonto_deadline: offset === null ? null : day(offset),
      })),
    });
    return tenant;
  }

  beforeAll(async () => {
    stubFirebaseAdminAuthForCustomClaimsE2e();
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    const tenant = await seed('pi-skonto', {
      NONE: null,
      'OLD-30': -30,
      YESTERDAY: -1,
      TODAY: 0,
      'IN-7': 7,
      'IN-8': 8,
    });
    await seed('pi-skonto-other', { FOREIGN: 0 });
    bearer = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
  });

  afterAll(async () => {
    for (const { tenantId } of tenants) {
      const prisma = createTenantAwarePrisma(basePrisma, tenantId);
      await prisma.purchaseInvoice.deleteMany({
        where: { tenant_id: tenantId },
      });
      await cleanupTestTenantGraph(prisma, tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  async function pages(order: 'asc' | 'desc') {
    const rows: Array<{ number: string; amount: string | null }> = [];
    for (const page of [1, 2, 3]) {
      const response = await request(app.getHttpServer())
        .get(BILLS)
        .query({ page, pageSize: 2, sortBy: 'skonto_deadline', order })
        .set('Authorization', bearer)
        .expect(200);
      expect(response.body.meta.total).toBe(6);
      for (const row of response.body.data) {
        rows.push({
          number: row.vendor_invoice_number,
          amount: row.skonto_amount,
        });
      }
    }
    return rows;
  }

  it('WHEN paged ascending THEN running deadlines come first with the amount, then expired, then none, without foreign bills', async () => {
    await expect(pages('asc')).resolves.toEqual([
      { number: 'TODAY', amount: '60.00' },
      { number: 'IN-7', amount: '60.00' },
      { number: 'IN-8', amount: '60.00' },
      { number: 'YESTERDAY', amount: null },
      { number: 'OLD-30', amount: null },
      { number: 'NONE', amount: null },
    ]);
  });

  it('WHEN paged descending THEN running deadlines still come first', async () => {
    const rows = await pages('desc');
    expect(rows.map((row) => row.number)).toEqual([
      'IN-8',
      'IN-7',
      'TODAY',
      'OLD-30',
      'YESTERDAY',
      'NONE',
    ]);
  });
});
