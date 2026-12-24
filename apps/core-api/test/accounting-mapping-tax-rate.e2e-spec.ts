import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import {
  createAccountingExportInvoice,
  openAccountingExportFinancePeriod,
  seedDeAccountingExportProfile,
} from './accounting-export-test-utils.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Accounting mapping tax-rate normalization (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantPrisma: PrismaService;
  let authService: AuthService;
  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;
  let authTokenA: string;
  let authTokenB: string;
  let deEntityId: string;
  let deSiteId: string;
  let customerId: string;
  let catalogItemId: string;
  let userId: string;

  beforeAll(async () => {
    app = await createE2eApp();

    prisma = app.get<PrismaService>(PrismaService);
    authService = app.get<AuthService>(AuthService);

    tenantA = await createTestTenant(prisma, 'aut2171a');
    tenantB = await createTestTenant(prisma, 'aut2171b');
    tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    authTokenA = createTestAuthToken(authService, tenantA);
    authTokenB = createTestAuthToken(authService, tenantB);

    // Invoice and sales order numbers are unique across tenants in this database,
    // and earlier suites can leave rows behind. Start from empty tables, as
    // accounting-export.e2e-spec.ts does.
    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE
        "accounting_exports",
        "credit_note_items",
        "credit_notes",
        "credit_note_sequences",
        "inventory_transactions",
        "inventory_stocks",
        "invoice_items",
        "invoices",
        "invoice_sequences",
        "sales_order_items",
        "sales_orders"
      CASCADE;
    `);

    const deEntity = await tenantPrisma.legalEntity.create({
      data: {
        tenant_id: tenantA.tenantId,
        name: 'Berlin Motors GmbH',
        country_iso: 'DE',
        is_active: true,
        address_street: 'Friedrichstraße 10',
        address_zip: '10117',
        address_city: 'Berlin',
        tax_number: '27/010/12345',
        payment_terms_days: 14,
        payment_terms_text: 'Zahlbar innerhalb von 14 Tagen.',
      },
    });
    deEntityId = deEntity.id;

    const deSite = await tenantPrisma.site.create({
      data: {
        tenant_id: tenantA.tenantId,
        legal_entity_id: deEntityId,
        code: 'DE-BER',
        name: 'Berlin Branch',
        timezone: 'Europe/Berlin',
        holiday_country_iso: 'DE',
        is_active: true,
      },
    });
    deSiteId = deSite.id;

    const user = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: tenantA.firebaseUid },
      select: { id: true },
    });
    userId = user.id;

    await tenantPrisma.siteMembership.create({
      data: {
        tenant_id: tenantA.tenantId,
        user_id: userId,
        site_id: deSiteId,
        is_active: true,
      },
    });
    await prisma.user.update({
      where: { id: userId },
      data: { active_site_id: deSiteId },
    });

    await seedDeAccountingExportProfile(prisma, tenantA.tenantId, deEntityId, {
      isEnabled: true,
    });
    await seedReadySellerAndAccountingProfile(prisma, tenantA.tenantId);

    const customer = await seedInvoiceReadyCustomer(prisma, tenantA.tenantId);
    customerId = customer.id;

    const catalogItem = await tenantPrisma.catalogItem.create({
      data: {
        tenant_id: tenantA.tenantId,
        sku: `AUT2171-${Date.now()}`,
        name: 'Brake Disc',
        cost_price: 20,
        retail_price: 40,
      },
    });
    catalogItemId = catalogItem.id;

    const location = await tenantPrisma.storageLocation.create({
      data: {
        tenant_id: tenantA.tenantId,
        code: `LOC-${deSiteId.slice(0, 8)}`,
        name: 'Warehouse',
        type: 'warehouse',
        site_id: deSiteId,
      },
    });
    await tenantPrisma.inventoryStock.create({
      data: {
        tenant_id: tenantA.tenantId,
        catalog_item_id: catalogItemId,
        site_id: deSiteId,
        location_id: location.id,
        quantity_on_hand: 100,
      },
    });

    await openAccountingExportFinancePeriod(tenantPrisma, tenantA.tenantId);
  });

  afterAll(async () => {
    await tenantPrisma.invoiceItem.deleteMany();
    await tenantPrisma.invoice.deleteMany();
    await tenantPrisma.invoiceSequence.deleteMany();
    await tenantPrisma.salesOrderItem.deleteMany();
    await tenantPrisma.salesOrder.deleteMany();
    await teardownTestApp(app, prisma);
  });

  it('keeps one rule per category after saving over legacy "19" rules and books the saved revenue account on the invoice', async () => {
    // The first revenue group sets the entity's required rate: DE standard rate 19 %.
    await tenantPrisma.revenueGroup.create({
      data: {
        tenant_id: tenantA.tenantId,
        name: 'de-standard',
        tax_rate: 19,
        account_number: '4000',
      },
    });
    // Legacy state: rules stored with the Decimal text "19" next to the seed rules.
    const legacyRules = [
      {
        sourceCategoryKey: 'labor',
        sourceCategoryLabel: 'Labor',
        taxMode: 'STANDARD',
        taxRate: '19',
        revenueAccount: '8999',
        taxTreatment: 'automatic',
      },
    ];
    await tenantPrisma.legalEntityAccountingProfile.updateMany({
      where: { legal_entity_id: deEntityId },
      data: { mapping_rules: legacyRules },
    });

    const profilePath = `/api/legal-entities/${deEntityId}/accounting-profile`;
    const loaded = await request(app.getHttpServer())
      .get(profilePath)
      .set('Authorization', `Bearer ${authTokenA}`)
      .expect(200);
    // The legacy "19" rule is reported normalized, so the settings UI finds it.
    expect(loaded.body.mapping_rules[0].taxRate).toBe('19.00');

    // Save like the settings UI: one rule per required category, using the category's own rate.
    const rules = (
      loaded.body.required_source_categories as {
        key: string;
        label: string;
        taxMode: string;
        taxRate: string;
      }[]
    ).map((category) => ({
      sourceCategoryKey: category.key,
      sourceCategoryLabel: category.label,
      taxMode: category.taxMode,
      taxRate: category.taxRate,
      revenueAccount: '8123',
      taxTreatment: 'automatic',
    }));
    const saved = await request(app.getHttpServer())
      .patch(profilePath)
      .set('Authorization', `Bearer ${authTokenA}`)
      .send({
        expectedVersion: loaded.body.version,
        mappingRules: [...legacyRules, ...rules],
      })
      .expect(200);

    const keys = (
      saved.body.mapping_rules as { sourceCategoryKey: string }[]
    ).map((rule) => rule.sourceCategoryKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(saved.body.mapping_readiness.unmapped_categories).toEqual([]);

    const invoice = await createAccountingExportInvoice(
      { app, tenantPrisma, authToken: authTokenA, customerId, catalogItemId },
      {
        quantity: 1,
        unitPrice: 100,
        invoiceDate: new Date().toISOString().slice(0, 10),
        siteId: deSiteId,
        legalEntityId: deEntityId,
      },
    );

    const items = await tenantPrisma.invoiceItem.findMany({
      where: { invoice_id: invoice.id, tenant_id: tenantA.tenantId },
    });
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(item.accounting_snapshot).toMatchObject({
        revenueAccount: '8123',
        taxRate: '19.00',
      });
    }
  });

  describe('AUT-2886: free lines at a rate other than the normal rate', () => {
    const profilePath = () =>
      `/api/legal-entities/${deEntityId}/accounting-profile`;

    // A free line (no catalog item) at the DE reduced rate 7 %, as a draft invoice dated today.
    async function createFreeLineDraft(taxRate: number): Promise<string> {
      const orderRes = await request(app.getHttpServer())
        .post('/api/sales-orders')
        .set('Authorization', `Bearer ${authTokenA}`)
        .send({
          customer_id: customerId,
          items: [
            { description: 'Betriebsanleitung', quantity: 1, unit_price: 50 },
          ],
        })
        .expect(201);
      await tenantPrisma.salesOrderItem.updateMany({
        where: { sales_order_id: orderRes.body.id },
        data: { tax_rate: taxRate },
      });
      await tenantPrisma.salesOrder.updateMany({
        where: { id: orderRes.body.id },
        data: { status: 'CONFIRMED' },
      });
      const invoiceRes = await request(app.getHttpServer())
        .post(`/api/sales-orders/${orderRes.body.id}/create-invoice`)
        .set('Authorization', `Bearer ${authTokenA}`)
        .expect(201);
      await tenantPrisma.invoice.updateMany({
        where: { id: invoiceRes.body.id },
        data: {
          date: new Date(`${new Date().toISOString().slice(0, 10)}T12:00:00.000Z`),
          site_id: deSiteId,
          legal_entity_id: deEntityId,
        },
      });
      return invoiceRes.body.id as string;
    }

    const finalize = (invoiceId: string) =>
      request(app.getHttpServer())
        .put(`/api/sales/invoices/${invoiceId}/finalize`)
        .set('Authorization', `Bearer ${authTokenA}`);

    async function saveRule(sourceCategoryKey: string, revenueAccount: string) {
      const loaded = await request(app.getHttpServer())
        .get(profilePath())
        .set('Authorization', `Bearer ${authTokenA}`)
        .expect(200);
      const offered = (
        loaded.body.optional_source_categories as {
          key: string;
          label: string;
          taxMode: string;
          taxRate: string;
        }[]
      ).find(
        (category) =>
          category.key === sourceCategoryKey && category.taxRate === '7.00',
      );
      // The settings UI offers a row for the 7 % rate; saving it is what the user does.
      expect(offered).toBeDefined();
      await request(app.getHttpServer())
        .patch(profilePath())
        .set('Authorization', `Bearer ${authTokenA}`)
        .send({
          expectedVersion: loaded.body.version,
          mappingRules: [
            ...loaded.body.mapping_rules,
            {
              sourceCategoryKey: offered!.key,
              sourceCategoryLabel: offered!.label,
              taxMode: offered!.taxMode,
              taxRate: offered!.taxRate,
              revenueAccount,
              taxTreatment: 'automatic',
            },
          ],
        })
        .expect(200);
    }

    async function snapshotOf(invoiceId: string) {
      const items = await tenantPrisma.invoiceItem.findMany({
        where: { invoice_id: invoiceId, tenant_id: tenantA.tenantId },
      });
      return items.map((item) => item.accounting_snapshot);
    }

    it('rejects a 7 % free line without mapping, then issues it after the 7 % manual-line row was saved', async () => {
      const invoiceId = await createFreeLineDraft(7);

      const rejected = await finalize(invoiceId);
      expect(rejected.status).toBe(422);
      expect(rejected.body.code).toBe('ACCOUNTING_MAPPING_INCOMPLETE');

      await saveRule('manual_line', '8444');
      await finalize(invoiceId).expect(200);

      expect(await snapshotOf(invoiceId)).toEqual([
        expect.objectContaining({ revenueAccount: '8444', taxRate: '7.00' }),
      ]);
    });

    it('issues a 7 % free line of the default manual revenue group after its 7 % row was saved', async () => {
      const group = await tenantPrisma.revenueGroup.findFirstOrThrow({
        where: { tenant_id: tenantA.tenantId, name: 'de-standard' },
      });
      await tenantPrisma.financeSettings.updateMany({
        where: { tenant_id: tenantA.tenantId },
        data: { default_revenue_group_manual_id: group.id },
      });
      const invoiceId = await createFreeLineDraft(7);

      await finalize(invoiceId).expect(422);

      await saveRule(`revenue_group:${group.id}`, '8555');
      await finalize(invoiceId).expect(200);

      expect(await snapshotOf(invoiceId)).toEqual([
        expect.objectContaining({ revenueAccount: '8555', taxRate: '7.00' }),
      ]);
    });
  });

  // AUT-3466: the revenue group dialog saves the group and then the profile rule.
  it('books the next invoice on the new account once the profile rule follows, and keeps issued ones', async () => {
    const group = await tenantPrisma.revenueGroup.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId, name: 'de-standard' },
    });
    await tenantPrisma.catalogItem.updateMany({
      where: { id: catalogItemId },
      data: { revenue_group_id: group.id },
    });
    const profilePath = `/api/legal-entities/${deEntityId}/accounting-profile`;
    const key = `revenue_group:${group.id}`;

    async function bookedAccounts(invoiceId: string) {
      const items = await tenantPrisma.invoiceItem.findMany({
        where: { invoice_id: invoiceId, tenant_id: tenantA.tenantId },
      });
      return items.map(
        (item) =>
          (item.accounting_snapshot as { revenueAccount: string })
            .revenueAccount,
      );
    }
    const issue = () =>
      createAccountingExportInvoice(
        { app, tenantPrisma, authToken: authTokenA, customerId, catalogItemId },
        {
          quantity: 1,
          unitPrice: 100,
          invoiceDate: new Date().toISOString().slice(0, 10),
          siteId: deSiteId,
          legalEntityId: deEntityId,
        },
      );
    async function moveRuleTo(revenueAccount: string) {
      const loaded = await request(app.getHttpServer())
        .get(profilePath)
        .set('Authorization', `Bearer ${authTokenA}`)
        .expect(200);
      await request(app.getHttpServer())
        .patch(profilePath)
        .set('Authorization', `Bearer ${authTokenA}`)
        .send({
          expectedVersion: loaded.body.version,
          mappingRules: (
            loaded.body.mapping_rules as { sourceCategoryKey: string }[]
          ).map((rule) =>
            rule.sourceCategoryKey === key
              ? { ...rule, revenueAccount }
              : rule,
          ),
        })
        .expect(200);
    }

    await moveRuleTo('4005');
    const before = await issue();

    await request(app.getHttpServer())
      .patch(`/api/finance/revenue-groups/${group.id}`)
      .set('Authorization', `Bearer ${authTokenA}`)
      .send({ account_number: '4006' })
      .expect(200);
    await moveRuleTo('4006');
    const after = await issue();

    expect(await bookedAccounts(after.id)).toEqual(['4006']);
    expect(await bookedAccounts(before.id)).toEqual(['4005']);
  });

  it('does not expose the profile to another tenant', async () => {
    await request(app.getHttpServer())
      .get(`/api/legal-entities/${deEntityId}/accounting-profile`)
      .set('Authorization', `Bearer ${authTokenB}`)
      .expect(404);
  });

  it('does not let another tenant save mapping rules', async () => {
    await request(app.getHttpServer())
      .patch(`/api/legal-entities/${deEntityId}/accounting-profile`)
      .set('Authorization', `Bearer ${authTokenB}`)
      .send({
        expectedVersion: 1,
        mappingRules: [
          {
            sourceCategoryKey: 'labor',
            sourceCategoryLabel: 'Labor',
            taxMode: 'STANDARD',
            taxRate: '20.0',
            revenueAccount: '8123',
            taxTreatment: 'automatic',
          },
        ],
      })
      .expect(404);
  });
});
