import { INestApplication } from '@nestjs/common';
import { EmployeeRole } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SiteService } from '../src/site/site.service.js';
import {
  runAs,
  type UiAuditSeedContext,
} from '../src/prisma/ui-audit-seed/ui-audit-context.js';
import { seedUiAuditLabor } from '../src/prisma/ui-audit-seed/ui-audit-labor.js';
import type { UiAuditMasterData } from '../src/prisma/ui-audit-seed/ui-audit-master-data.js';
import {
  bootstrapE2eApp,
  deleteDocumentBrandRows,
} from './helpers/e2e-suite.js';
import { createWorkshopVehicle } from './helpers/workshop-invoicing-suite.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

// The whole scenario is pinned to this seed clock: Wednesday 10:00 Vienna, so the previous month
// is October and the current week runs Monday 2 to Sunday 8 November.
const fixtureSeedClock = new Date('2026-11-04T09:00:00.000Z');
const PREVIOUS_MONTH = { from: '2026-10-01', to: '2026-10-31' };
const CURRENT_MONTH = { from: '2026-11-01', to: '2026-11-30' };
const CURRENT_WEEK = { from: '2026-11-02', to: '2026-11-08' };

type KpiRow = {
  mechanic_name: string | null;
  utilisation_percent: string | null;
  productivity_percent: string | null;
  sold_hours: string;
  clocked_hours: string;
};

/**
 * AUT-2087: the UI audit seed records labor time per mechanic so that the workshop KPI report
 * (`/workshop/reports/kpis`) and the dashboard KPI card show real values. This suite runs the
 * labor step on a fresh tenant with MAIN and GRZ at a fixed clock and reads the report API.
 */
describe('UI audit seed labor time for workshop KPIs (AUT-2087, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let ctx: UiAuditSeedContext;
  let master: UiAuditMasterData;
  let token: string;

  beforeAll(async () => {
    ({ app, basePrisma: prisma } = await bootstrapE2eApp());
    tenant = await createTestTenant(prisma, 'aut2087');
    // Per-person figures are part of what this spec checks (AUT-3975).
    await prisma.tenant.update({
      where: { id: tenant.tenantId },
      data: { person_report_enabled_at: new Date() },
    });
    token = createTestAuthToken(app.get(AuthService), tenant);
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    await seedReadySellerAndAccountingProfile(tenantPrisma, tenant.tenantId);

    const user = await tenantPrisma.user.findFirstOrThrow({
      where: { email: tenant.email },
      select: { id: true },
    });
    const main = await tenantPrisma.site.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, code: 'MAIN' },
      select: { id: true, legal_entity_id: true },
    });
    const siteService = app.get(SiteService);
    const grz = await runWithTenantContext(tenant.tenantId, () =>
      siteService.createSite({
        legalEntityId: main.legal_entity_id,
        code: 'GRZ',
        name: 'Graz Workshop',
      }),
    );
    await runWithTenantContext(tenant.tenantId, () =>
      siteService.addSiteMembership(grz.id, { userId: user.id }),
    );

    // What the master data step provides: a Vienna mechanic, customers and vehicles.
    await tenantPrisma.employee.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Florian Brandl',
        role: EmployeeRole.MECHANIC,
        hired_on: new Date('2021-09-01T00:00:00.000Z'),
        annual_leave_minutes: 25 * 8 * 60,
      },
    });
    const customer = await tenantPrisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        type: 'PRIVATE',
        first_name: 'Johanna',
        last_name: 'Huber',
        email: `aut2087-${tenant.tenantId}@example.com`,
        address_street: 'Mariahilfer Straße 112',
        address_zip: '1070',
        address_city: 'Wien',
        address_country: 'AT',
      },
    });
    const vehicle = async () => ({
      id: await createWorkshopVehicle(tenantPrisma, customer.id),
      customerId: customer.id,
    });
    master = {
      vehicles: { golf: await vehicle(), octavia: await vehicle() },
      bays: { main: [], graz: [] },
    } as unknown as UiAuditMasterData;

    ctx = {
      app,
      prisma,
      tenantId: tenant.tenantId,
      sites: { main: main.id, graz: grz.id },
      admin: {
        firebaseUid: tenant.firebaseUid,
        email: tenant.email,
        role: tenant.role,
      },
      log: () => undefined,
    };
    await seedLabor();
  }, 600_000);

  afterAll(async () => {
    if (tenant) {
      const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
      await deleteDocumentBrandRows(prisma, tenantPrisma, tenant.tenantId);
      await cleanupTestTenantGraph(prisma, tenant.tenantId).catch(
        () => undefined,
      );
    }
    await teardownTestApp(app, prisma);
  });

  async function report(
    siteId: string,
    range: { from: string; to: string },
  ): Promise<{ data: KpiRow[]; totals: KpiRow }> {
    const response = await request(app.getHttpServer())
      .get('/api/reports/workshop-kpis/mechanics')
      .query({ siteId, ...range, groupBy: 'mechanic' })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return response.body;
  }

  /** The seed runs its steps as the admin at MAIN, like `runUiAuditSeed`. */
  function seedLabor() {
    return runAs(ctx, ctx.sites.main, () =>
      seedUiAuditLabor(ctx, master, fixtureSeedClock),
    );
  }

  const positive = (value: string | null) => Number(value ?? 0);

  /** Every mechanic row has utilisation, efficiency and sold hours above zero. */
  async function expectMechanicKpis(
    site: 'main' | 'graz',
    range: { from: string; to: string },
    mechanics: string[],
  ) {
    const { data } = await report(ctx.sites[site], range);
    expect(data.map((row) => row.mechanic_name)).toEqual(mechanics);
    for (const row of data) {
      expect(positive(row.utilisation_percent)).toBeGreaterThan(0);
      expect(positive(row.productivity_percent)).toBeGreaterThan(0);
      expect(positive(row.sold_hours)).toBeGreaterThan(0);
    }
  }

  /** The dashboard card reads the month totals of utilisation and efficiency. */
  async function expectDashboardTotals(
    site: 'main' | 'graz',
    range: { from: string; to: string },
  ) {
    const { totals } = await report(ctx.sites[site], range);
    expect(positive(totals.utilisation_percent)).toBeGreaterThan(0);
    expect(positive(totals.productivity_percent)).toBeGreaterThan(0);
  }

  function kpiCounts() {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    const where = { tenant_id: tenant.tenantId };
    return Promise.all([
      tenantPrisma.workshopOrder.count({
        where: { ...where, site_id: { in: [ctx.sites.main, ctx.sites.graz] } },
      }),
      tenantPrisma.invoice.count({ where }),
      tenantPrisma.laborEntry.count({ where }),
    ]);
  }

  it('gives the Vienna mechanic KPIs > 0 for the previous month', async () => {
    await expectMechanicKpis('main', PREVIOUS_MONTH, ['Florian Brandl']);
  });

  it('gives the Vienna mechanic KPIs > 0 for the current week', async () => {
    await expectMechanicKpis('main', CURRENT_WEEK, ['Florian Brandl']);
  });

  it('gives Stefan Wallner at GRZ KPIs > 0 for the previous month', async () => {
    await expectMechanicKpis('graz', PREVIOUS_MONTH, ['Stefan Wallner']);
  });

  it('gives Stefan Wallner at GRZ KPIs > 0 for the current week', async () => {
    await expectMechanicKpis('graz', CURRENT_WEEK, ['Stefan Wallner']);
  });

  it('gives the dashboard KPI card totals > 0 for the current month at both sites', async () => {
    await expectDashboardTotals('main', CURRENT_MONTH);
    await expectDashboardTotals('graz', CURRENT_MONTH);
  });

  it('gives the dashboard KPI card totals > 0 for the previous month at both sites', async () => {
    await expectDashboardTotals('main', PREVIOUS_MONTH);
    await expectDashboardTotals('graz', PREVIOUS_MONTH);
  });

  it('writes no labor entry and no invoice after the seed clock', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    const where = { tenant_id: tenant.tenantId };
    const latestEntry = await tenantPrisma.laborEntry.aggregate({
      where,
      _max: { ended_at: true },
    });
    const latestInvoice = await tenantPrisma.invoice.aggregate({
      where,
      _max: { date: true },
    });
    expect(latestEntry._max.ended_at!.getTime()).toBeLessThanOrEqual(
      fixtureSeedClock.getTime(),
    );
    expect(latestInvoice._max.date!.getTime()).toBeLessThanOrEqual(
      fixtureSeedClock.getTime(),
    );
  });

  it('adds no order, invoice or labor entry on a second run', async () => {
    const before = await kpiCounts();
    expect(before.every((count) => count > 0)).toBe(true);

    await seedLabor();

    expect(await kpiCounts()).toEqual(before);
  });
});
