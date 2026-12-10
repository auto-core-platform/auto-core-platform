import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { RZL_SERIALIZER_RELEASE_ENV } from '../src/finance/accounting-profile/accounting-profile.codes.js';
import { InventoryItemMutationsService } from '../src/inventory/inventory-item-mutations.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  UI_AUDIT_BLOCKED_CASES,
  previousMonthEnd,
  seedUiAuditAccountingExport,
  seedUiAuditAccountingProfile,
} from '../src/prisma/ui-audit-seed/ui-audit-accounting-export.js';
import {
  runAs,
  service,
  type UiAuditSeedContext,
} from '../src/prisma/ui-audit-seed/ui-audit-context.js';
import { viennaDate } from '../src/prisma/ui-audit-seed/ui-audit-dates.js';
import {
  createAccountingExportInvoice,
  openAccountingExportFinancePeriod,
} from './accounting-export-test-utils.js';
import { buildDemoWorkshopAccountingMappingRules } from '../src/prisma/fixtures/demo-legal-entity-accounting-profile.fixture.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { seedInvoiceReadyCustomer } from './invoice-snapshot-v2-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';

/**
 * AUT-1312: the UI audit seed gives the demo legal entity an enabled RZL profile, three blocked
 * invoices, two stock adjustments and a lock date at the end of last month. This suite runs the
 * seed steps on a fresh AT tenant that starts like "prisma db seed" (DATEV profile, disabled) and
 * checks the export readiness, preview and create through the real API.
 */
describe('UI audit seed accounting export (AUT-1312, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantPrisma: PrismaService;
  let authService: AuthService;
  let tenant: TestTenantResult;
  let authToken: string;
  let entityId: string;
  let ctx: UiAuditSeedContext;
  let master: { customers: { huber: string } };
  let previousReleaseFlag: string | undefined;

  const today = viennaDate(0);
  const monthStart = `${today.slice(0, 8)}01`;
  const monthEnd = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7), 0))
    .toISOString()
    .slice(0, 10);
  const lastMonthEnd = previousMonthEnd();
  const lastMonthStart = `${lastMonthEnd.slice(0, 8)}01`;

  beforeAll(async () => {
    previousReleaseFlag = process.env[RZL_SERIALIZER_RELEASE_ENV];
    process.env[RZL_SERIALIZER_RELEASE_ENV] = 'true';
    app = await createE2eApp();
    prisma = app.get<PrismaService>(PrismaService);
    authService = app.get<AuthService>(AuthService);

    tenant = await createTestTenant(prisma, 'aut1312');
    tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    authToken = createTestAuthToken(authService, tenant);
    const user = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
      select: { id: true },
    });

    // createTestTenant provides the AT legal entity and the MAIN site.
    const site = await tenantPrisma.site.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, code: 'MAIN' },
      select: { id: true, legal_entity_id: true },
    });
    entityId = site.legal_entity_id;
    await tenantPrisma.legalEntity.updateMany({
      where: { id: entityId },
      data: {
        address_street: 'Hauptstraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        vat_id: 'ATU12345678',
        payment_terms_days: 14,
        payment_terms_text: 'Zahlbar innerhalb von 14 Tagen.',
      },
    });
    await prisma.user.update({
      where: { id: user.id },
      data: { active_site_id: site.id },
    });

    // "prisma db seed": the AT entity holds the DATEV (DE) profile, disabled.
    const revenueGroups = await tenantPrisma.revenueGroup.findMany({
      where: { tenant_id: tenant.tenantId },
      orderBy: { id: 'asc' },
    });
    await tenantPrisma.legalEntityAccountingProfile.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: entityId,
        profile_code: 'ACP-DATEV-DE-EUR-1',
        format_version: 'EXTF-700-Buchungsstapel-13',
        chart: 'SKR03',
        account_length: 4,
        advisor_number: '12345',
        client_number: '1',
        fiscal_year_start_month: 1,
        default_debtor_account: '1000',
        mapping_rules: buildDemoWorkshopAccountingMappingRules(revenueGroups),
        is_enabled: false,
      },
    });
    await openAccountingExportFinancePeriod(tenantPrisma, tenant.tenantId);

    const customer = await seedInvoiceReadyCustomer(prisma, tenant.tenantId);
    master = { customers: { huber: customer.id } };

    // Stocked bin and part, as "ui-audit-bins" leaves them.
    const warehouse = await tenantPrisma.storageLocation.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: site.id,
        code: 'WH-VIE-01',
        name: 'Lager',
        type: 'warehouse',
      },
    });
    const bin = await tenantPrisma.storageLocation.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: site.id,
        code: 'WH-VIE-01-A01',
        name: 'Regal A, Fach 01',
        type: 'bin',
        parent_id: warehouse.id,
      },
    });
    const part = await tenantPrisma.catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: 'OF-1007-MAH',
        name: 'Ölfilter',
        cost_price: 10,
        retail_price: 20,
      },
    });
    const invoicePart = await tenantPrisma.catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `AUT1312-${Date.now()}`,
        name: 'Brake Pad',
        cost_price: 20,
        retail_price: 40,
      },
    });
    await tenantPrisma.inventoryStock.create({
      data: {
        tenant_id: tenant.tenantId,
        catalog_item_id: invoicePart.id,
        site_id: site.id,
        location_id: warehouse.id,
        quantity_on_hand: 100,
      },
    });

    ctx = {
      app,
      prisma,
      tenantId: tenant.tenantId,
      sites: { main: site.id, graz: site.id },
      admin: {
        firebaseUid: tenant.firebaseUid,
        email: tenant.email,
        role: tenant.role,
      },
      log: () => undefined,
    };

    await runAs(ctx, site.id, async () => {
      await service(ctx, InventoryItemMutationsService).receiveStock(part.id, {
        locationId: bin.id,
        quantity: 8,
      });
      // Same order as the seed: profile first, then the invoices, then the export step.
      await seedUiAuditAccountingProfile(ctx);
      const base = {
        app,
        tenantPrisma,
        authToken,
        customerId: customer.id,
        catalogItemId: invoicePart.id,
      };
      const input = {
        quantity: 1,
        unitPrice: 100,
        siteId: site.id,
        legalEntityId: entityId,
      };
      await createAccountingExportInvoice(base, {
        ...input,
        invoiceDate: today,
      });
      await createAccountingExportInvoice(base, {
        ...input,
        invoiceDate: lastMonthEnd,
      });
      await seedUiAuditAccountingExport(ctx, master);
    });
  });

  afterAll(async () => {
    if (previousReleaseFlag === undefined) {
      delete process.env[RZL_SERIALIZER_RELEASE_ENV];
    } else {
      process.env[RZL_SERIALIZER_RELEASE_ENV] = previousReleaseFlag;
    }
    // Invoice numbers are unique across tenants, so this tenant's invoices must not outlive the suite.
    await tenantPrisma.invoiceItem.deleteMany();
    await tenantPrisma.invoice.deleteMany();
    await tenantPrisma.invoiceSequence.deleteMany();
    await cleanupTestTenantGraph(prisma, tenant.tenantId).catch(
      () => undefined,
    );
    await teardownTestApp(app, prisma);
  });

  function readiness(dateFrom: string, dateTo: string) {
    return request(app.getHttpServer())
      .get('/api/finance/accounting-export-readiness')
      .query({ legalEntityId: entityId, dateFrom, dateTo, limit: 100 })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
  }

  function previewLastMonth() {
    return request(app.getHttpServer())
      .post('/api/finance/accounting-exports/preview')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        legalEntityId: entityId,
        dateFrom: lastMonthStart,
        dateTo: lastMonthEnd,
      });
  }

  it('shows exportable and blocked documents with three reasons this month', async () => {
    const { body } = await readiness(monthStart, monthEnd);

    expect(body.summary.exportableCount).toBeGreaterThan(0);
    expect(body.summary.blockedCount).toBeGreaterThanOrEqual(
      UI_AUDIT_BLOCKED_CASES.length,
    );
    const codes = body.summary.reasons.map(
      (reason: { code: string }) => reason.code,
    );
    expect(codes).toEqual(
      expect.arrayContaining([
        'CANCELLED_DOCUMENT',
        'UNSUPPORTED_EXPORT_TAX_MODE',
        'ACCOUNTING_MAPPING_INCOMPLETE',
      ]),
    );
    expect(codes).not.toContain('UNSUPPORTED_EXPORT_COUNTRY');
    expect(body.exportProfile).toMatchObject({
      configured: true,
      canGenerate: true,
    });
    expect(body.exportProfile.gaps).toEqual([]);
    expect(body.periodClosed).toBe(false);
  });

  it('has a stock adjustment in the export scope this month and last month', async () => {
    for (const [from, to] of [
      [monthStart, monthEnd],
      [lastMonthStart, lastMonthEnd],
    ]) {
      const { body } = await readiness(from, to);
      const kind = body.summary.documentKinds.find(
        (entry: { kind: string }) => entry.kind === 'STOCK_ADJUSTMENT',
      );
      expect(kind?.documentCount).toBeGreaterThanOrEqual(1);
    }
  });

  it('previews and creates the export for last month, and refuses this month', async () => {
    const preview = await previewLastMonth().expect(200);
    expect(preview.body.blockers).toEqual([]);
    expect(preview.body.rowCount).toBeGreaterThan(0);
    expect(preview.body.canGenerate).toBe(true);

    const created = await request(app.getHttpServer())
      .post('/api/finance/accounting-exports')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        legalEntityId: entityId,
        dateFrom: lastMonthStart,
        dateTo: lastMonthEnd,
        previewHash: preview.body.previewHash,
        profileVersion: preview.body.profileVersion,
        idempotencyKey: `uia-${randomUUID()}`,
        acknowledgeOverlap: true,
      })
      .expect(201);
    expect(created.body.filename).toMatch(/^RZL_.*\.csv$/);

    const open = await request(app.getHttpServer())
      .post('/api/finance/accounting-exports/preview')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ legalEntityId: entityId, dateFrom: monthStart, dateTo: monthEnd })
      .expect(422);
    expect(open.body.code ?? open.body.message?.code).toBe(
      'EXPORT_PERIOD_NOT_CLOSED',
    );
  });

  it('adds nothing on a second run and keeps all rows in the demo tenant', async () => {
    const count = async () => ({
      invoices: await tenantPrisma.invoice.count({
        where: { tenant_id: tenant.tenantId },
      }),
      orders: await tenantPrisma.salesOrder.count({
        where: { tenant_id: tenant.tenantId, notes: { startsWith: 'UIA-AEX' } },
      }),
      adjustments: await tenantPrisma.inventoryTransaction.count({
        where: {
          tenant_id: tenant.tenantId,
          site_id: ctx.sites.main,
          note: { startsWith: 'UIA-AEX stock adjustment' },
        },
      }),
    });
    const settings = () =>
      tenantPrisma.financeSettings.findFirstOrThrow({
        select: { lock_date: true },
      });
    const adjustmentDates = async () =>
      (
        await tenantPrisma.inventoryTransaction.findMany({
          where: {
            tenant_id: tenant.tenantId,
            site_id: ctx.sites.main,
            note: { startsWith: 'UIA-AEX stock adjustment' },
          },
          select: { note: true, createdAt: true },
          orderBy: { note: 'asc' },
        })
      ).map((row) => [row.note, row.createdAt.toISOString()]);
    const datesBefore = await adjustmentDates();
    const before = await count();
    const lockBefore = (await settings()).lock_date;

    await runAs(ctx, ctx.sites.main, async () => {
      await seedUiAuditAccountingProfile(ctx);
      await seedUiAuditAccountingExport(ctx, master);
    });

    expect(await count()).toEqual(before);
    expect(await adjustmentDates()).toEqual(datesBefore);
    expect(before.orders).toBe(UI_AUDIT_BLOCKED_CASES.length);
    expect(before.adjustments).toBe(2);
    expect((await settings()).lock_date).toEqual(lockBefore);

    // Rows of the demo keys exist in no other tenant.
    const strays = await prisma.$queryRaw<{ total: bigint }[]>`
      SELECT COUNT(*) AS total FROM sales_orders
      WHERE notes LIKE 'UIA-AEX%' AND tenant_id <> ${tenant.tenantId}`;
    expect(Number(strays[0].total)).toBe(0);
  });
});
