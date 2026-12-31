import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import {
  DEFAULT_RZL_FORMAT_VERSION,
  RZL_SERIALIZER_RELEASE_ENV,
} from '../src/finance/accounting-profile/accounting-profile.codes.js';
import {
  taxCaseSourceCategoryKey,
  type TaxFreeCase,
} from '../src/finance/accounting-profile/accounting-profile.types.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  buildDeMappingRules,
  closeFinancePeriod,
  openAccountingExportFinancePeriod,
} from './accounting-export-test-utils.js';
import { closedPastMonth } from './dunning-export-test-utils.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { backdateIssuedInvoice } from './invoice-date-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';

type CaseSetup = {
  taxCase: TaxFreeCase;
  customer: 'euCompany' | 'thirdCompany';
  account: string;
  steuercode: string;
  legalText: string;
};

const CASES: CaseSetup[] = [
  {
    taxCase: 'IC_SUPPLY',
    customer: 'euCompany',
    account: '4100',
    steuercode: '41',
    legalText: 'Steuerfreie innergemeinschaftliche Lieferung',
  },
  {
    taxCase: 'REVERSE_CHARGE',
    customer: 'euCompany',
    account: '4200',
    steuercode: '42',
    legalText:
      'Übergang der Steuerschuld auf den Leistungsempfänger (Reverse Charge)',
  },
  {
    taxCase: 'EXPORT',
    customer: 'thirdCompany',
    account: '4300',
    steuercode: '43',
    legalText: 'Steuerfreie Ausfuhrlieferung',
  },
  {
    taxCase: 'THIRD_COUNTRY_SERVICE',
    customer: 'thirdCompany',
    account: '4400',
    steuercode: '44',
    legalText: 'Nicht steuerbare Leistung, Leistungsort beim Empfänger',
  },
];

/** AUT-3330: an invoice to an EU or third-country company is issued without VAT, with its legal text. */
describe('Invoice tax case (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantPrisma: PrismaService;
  let authService: AuthService;
  let tenant: TestTenantResult;
  let token: string;
  let entityId: string;
  let siteId: string;
  let catalogItemId: string;
  let previousReleaseFlag: string | undefined;
  const customers = {} as Record<
    'euCompany' | 'thirdCompany' | 'domestic' | 'euNoUid',
    string
  >;

  const http = () => app.getHttpServer();
  const auth = () => `Bearer ${token}`;
  const put = (url: string, body?: object) =>
    request(http()).put(url).set('Authorization', auth()).send(body);
  const month = closedPastMonth();

  beforeAll(async () => {
    previousReleaseFlag = process.env[RZL_SERIALIZER_RELEASE_ENV];
    process.env[RZL_SERIALIZER_RELEASE_ENV] = 'true';
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    prisma = app.get(PrismaService);
    authService = app.get(AuthService);
    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE "accounting_exports", "credit_note_items", "credit_notes", "credit_note_sequences",
        "inventory_transactions", "inventory_stocks", "invoice_items", "invoices", "invoice_sequences",
        "sales_order_items", "sales_orders" CASCADE;
    `);
    tenant = await createTestTenant(prisma, 'aut3330');
    tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    token = createTestAuthToken(authService, tenant);

    const user = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
      select: { id: true },
    });
    const entity = await tenantPrisma.legalEntity.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Wien Motors GmbH',
        country_iso: 'AT',
        is_active: true,
        address_street: 'Hauptstraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        vat_id: 'ATU12345678',
        payment_terms_days: 14,
        payment_terms_text: 'Zahlbar innerhalb von 14 Tagen.',
      },
    });
    entityId = entity.id;
    const site = await tenantPrisma.site.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: entityId,
        code: 'AT-WIEN',
        name: 'Wien Branch',
        timezone: 'Europe/Vienna',
        holiday_country_iso: 'AT',
        is_active: true,
      },
    });
    siteId = site.id;
    await tenantPrisma.siteMembership.createMany({
      data: [{ tenant_id: tenant.tenantId, user_id: user.id, site_id: siteId }],
    });
    await prisma.user.update({
      where: { id: user.id },
      data: { active_site_id: siteId },
    });

    const revenueGroups = await tenantPrisma.revenueGroup.findMany({
      where: { tenant_id: tenant.tenantId },
      orderBy: { id: 'asc' },
    });
    await tenantPrisma.legalEntityAccountingProfile.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: entityId,
        profile_code: 'ACP-RZL-AT-EUR-1',
        format_version: DEFAULT_RZL_FORMAT_VERSION,
        chart: 'UGB',
        account_length: 4,
        fiscal_year_start_month: 1,
        default_debtor_account: '2000',
        mapping_rules: [
          ...buildDeMappingRules('20.00', revenueGroups),
          ...CASES.map((entry) => ({
            sourceCategoryKey: taxCaseSourceCategoryKey(entry.taxCase),
            sourceCategoryLabel: entry.taxCase,
            taxMode: 'STANDARD',
            taxRate: '0.00',
            revenueAccount: entry.account,
            taxTreatment: 'automatic',
          })),
        ],
        serializer_params: {
          rzl: {
            firmNumber: 'FN-AT-1',
            costCenterLength: null,
            steuercodes: {
              vat20: '20',
              vat13: '13',
              vat10: '10',
              icSupply: '41',
              reverseCharge: '42',
              export: '43',
              thirdCountryService: '44',
            },
          },
        },
        is_enabled: true,
      },
    });

    const createCustomer = async (data: {
      email: string;
      country: string;
      vatId: string | null;
    }) =>
      (
        await tenantPrisma.customer.create({
          data: {
            tenant_id: tenant.tenantId,
            type: 'COMPANY',
            company_name: `Firma ${data.email}`,
            first_name: 'Erika',
            last_name: 'Muster',
            email: data.email,
            vat_id: data.vatId,
            address_street: 'Kundenstraße 2',
            address_zip: '10115',
            address_city: 'Stadt',
            address_country: data.country,
            payment_mode: 'ON_ACCOUNT',
          },
        })
      ).id;
    customers.euCompany = await createCustomer({
      email: 'eu@example.com',
      country: 'DE',
      vatId: 'DE123456789',
    });
    customers.thirdCompany = await createCustomer({
      email: 'ch@example.com',
      country: 'CH',
      vatId: null,
    });
    customers.domestic = await createCustomer({
      email: 'at@example.com',
      country: 'AT',
      vatId: 'ATU87654321',
    });
    customers.euNoUid = await createCustomer({
      email: 'nouid@example.com',
      country: 'DE',
      vatId: 'DE12',
    });

    const catalogItem = await tenantPrisma.catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `AUT3330-${randomUUID()}`,
        name: 'Brake Pad',
        cost_price: 20,
        retail_price: 40,
      },
    });
    catalogItemId = catalogItem.id;
    const location = await tenantPrisma.storageLocation.create({
      data: {
        tenant_id: tenant.tenantId,
        code: 'LOC-AUT3330',
        name: 'Warehouse',
        type: 'warehouse',
        site_id: siteId,
      },
    });
    await tenantPrisma.inventoryStock.create({
      data: {
        tenant_id: tenant.tenantId,
        catalog_item_id: catalogItemId,
        site_id: siteId,
        location_id: location.id,
        quantity_on_hand: 100,
      },
    });
    await openAccountingExportFinancePeriod(tenantPrisma, tenant.tenantId);
  });

  afterAll(async () => {
    if (previousReleaseFlag === undefined) {
      delete process.env[RZL_SERIALIZER_RELEASE_ENV];
    } else {
      process.env[RZL_SERIALIZER_RELEASE_ENV] = previousReleaseFlag;
    }
    // Invoice numbers are unique across tenants, so this tenant's invoices must not outlive the suite.
    await tenantPrisma.staffTask.deleteMany();
    await tenantPrisma.invoiceItem.deleteMany();
    await tenantPrisma.invoice.deleteMany();
    await tenantPrisma.invoiceSequence.deleteMany();
    await teardownTestApp(app, prisma);
  });

  async function draftInvoice(customerId: string, extraItems?: object[]) {
    const order = await request(http())
      .post('/api/sales-orders')
      .set('Authorization', auth())
      .send({
        customer_id: customerId,
        items: extraItems ?? [
          {
            catalog_item_id: catalogItemId,
            description: 'Brake Pad',
            quantity: 1,
            unit_price: 100,
            tax_rate: 20,
          },
        ],
      })
      .expect(201);
    await tenantPrisma.salesOrder.updateMany({
      where: { id: order.body.id },
      data: { status: 'CONFIRMED' },
    });
    const invoice = await request(http())
      .post(`/api/sales-orders/${order.body.id}/create-invoice`)
      .set('Authorization', auth())
      .expect(201);
    await tenantPrisma.invoice.updateMany({
      where: { id: invoice.body.id },
      data: { site_id: siteId, legal_entity_id: entityId },
    });
    return invoice.body.id as string;
  }

  const setTaxCase = (invoiceId: string, body: object) =>
    put(`/api/invoices/${invoiceId}/tax-case`, body);
  const finalize = (invoiceId: string) =>
    put(`/api/sales/invoices/${invoiceId}/finalize`);
  const confirmed = (taxCase: string) => ({
    taxCase,
    viesMissingConfirmed: true,
  });

  it('issues every tax case at 0 % with its legal text and books it to its own account', async () => {
    const issued: string[] = [];
    for (const entry of CASES) {
      const id = await draftInvoice(customers[entry.customer]);
      const view = await setTaxCase(id, confirmed(entry.taxCase)).expect(200);
      expect(view.body.taxCase).toBe(entry.taxCase);
      await finalize(id).expect(200);

      const invoice = await tenantPrisma.invoice.findFirstOrThrow({
        where: { id },
        include: { items: true },
      });
      expect(invoice.total_tax?.toFixed(2)).toBe('0.00');
      expect(invoice.total_gross?.toFixed(2)).toBe('100.00');
      expect(invoice.items.map((item) => item.tax_rate.toFixed(2))).toEqual([
        '0.00',
      ]);
      expect(invoice.snapshot).toMatchObject({
        total_tax: '0.00',
        tax_case: { code: entry.taxCase, legal_text: entry.legalText },
      });
      await backdateIssuedInvoice(tenantPrisma, id, month.invoiceDay);
      issued.push(id);
    }
    expect(
      (
        await tenantPrisma.invoice.findFirstOrThrow({
          where: { id: issued[0] },
        })
      ).snapshot,
    ).toMatchObject({
      tax_case: {
        seller_vat_id: 'ATU12345678',
        customer_vat_id: 'DE123456789',
      },
    });

    // The missing proof becomes a task for accounting; a service has no proof to file.
    const tasks = await tenantPrisma.staffTask.findMany({
      where: { invoice_id: { in: issued } },
    });
    expect(tasks).toHaveLength(3);
    expect(tasks.every((task) => task.assignee_role === 'ACCOUNTING')).toBe(
      true,
    );

    await closeFinancePeriod(prisma, tenant.tenantId, month.dateTo);
    const range = {
      legalEntityId: entityId,
      dateFrom: month.dateFrom,
      dateTo: month.dateTo,
    };
    const preview = await request(http())
      .post('/api/finance/accounting-exports/preview')
      .set('Authorization', auth())
      .send(range)
      .expect(200);
    expect(preview.body.blockers).toEqual([]);
    expect(preview.body.rowCount).toBe(CASES.length);
    const run = await request(http())
      .post('/api/finance/accounting-exports')
      .set('Authorization', auth())
      .send({
        ...range,
        previewHash: preview.body.previewHash,
        profileVersion: preview.body.profileVersion,
        idempotencyKey: `aut3330-${randomUUID()}`,
        acknowledgeOverlap: true,
      })
      .expect(201);
    const csv = await request(http())
      .get(`/api/finance/accounting-exports/${run.body.id}/download`)
      .set('Authorization', auth())
      .responseType('blob')
      .expect(200);
    const lines = (csv.body as Buffer)
      .toString('latin1')
      .split('\r\n')
      .map((line) => line.split(';'));
    for (const entry of CASES) {
      // Counter line: account, Habenbetrag, USt-Schluessel; EU cases carry the buyer's VAT ID.
      const line = lines.find((fields) => fields[0] === entry.account);
      expect([line?.[1], line?.[7], line?.[16]]).toEqual([
        '2000',
        '100,00',
        entry.steuercode,
      ]);
      expect(line?.[25]).toBe(
        entry.customer === 'euCompany' ? 'DE123456789' : '',
      );
    }

    const monthKey = month.invoiceDay.slice(0, 7);
    const statement = await request(http())
      .get('/api/finance/recapitulative-statement')
      .query({ fromMonth: monthKey, toMonth: monthKey })
      .set('Authorization', auth())
      .expect(200);
    expect(statement.body.rows).toEqual([
      expect.objectContaining({
        customerVatId: 'DE123456789',
        sellerVatId: 'ATU12345678',
        kind: 'SERVICE',
        netAmount: '100.00',
      }),
      expect.objectContaining({ kind: 'SUPPLY', netAmount: '100.00' }),
    ]);
    const empty = await request(http())
      .get('/api/finance/recapitulative-statement')
      .query({ fromMonth: '1999-01', toMonth: '1999-01' })
      .set('Authorization', auth())
      .expect(200);
    expect(empty.body.rows).toEqual([]);
  });

  it('proposes a case and keeps domestic VAT until a person confirms one', async () => {
    const id = await draftInvoice(customers.euCompany);
    const view = await request(http())
      .get(`/api/invoices/${id}/tax-case`)
      .set('Authorization', auth())
      .expect(200);
    expect(view.body).toMatchObject({
      taxCase: 'DOMESTIC',
      suggestion: 'IC_SUPPLY',
    });
    await finalize(id).expect(200);
    const invoice = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id },
    });
    expect(invoice.total_tax?.toFixed(2)).toBe('20.00');
    expect(invoice.snapshot).not.toHaveProperty('tax_case');
  });

  it('refuses a tax-free case without a valid UID', async () => {
    const id = await draftInvoice(customers.euNoUid);
    const refused = await setTaxCase(id, confirmed('IC_SUPPLY')).expect(422);
    expect(refused.body).toMatchObject({
      code: 'INVOICE_TAX_CASE_NOT_ALLOWED',
      missingFields: ['customer_uid'],
    });
    await setTaxCase(
      await draftInvoice(customers.domestic),
      confirmed('REVERSE_CHARGE'),
    ).expect(422);
  });

  it('issues an EU case without a recorded VIES check only after confirmation', async () => {
    const id = await draftInvoice(customers.euCompany);
    await setTaxCase(id, { taxCase: 'REVERSE_CHARGE' }).expect(200);
    const refused = await finalize(id).expect(422);
    expect(refused.body.code).toBe('INVOICE_TAX_CASE_VIES_UNCONFIRMED');
    await setTaxCase(id, {
      taxCase: 'REVERSE_CHARGE',
      viesResult: 'VALID',
      viesCheckedOn: new Date().toISOString().slice(0, 10),
    }).expect(200);
    await finalize(id).expect(200);
    await setTaxCase(id, { taxCase: 'DOMESTIC' }).expect(409);
  });

  it('starts domestic again when the customer of a draft changes', async () => {
    const id = await draftInvoice(customers.euCompany);
    await setTaxCase(id, {
      taxCase: 'IC_SUPPLY',
      viesResult: 'VALID',
      viesCheckedOn: new Date().toISOString().slice(0, 10),
      proofPresent: true,
    }).expect(200);

    await request(http())
      .patch(`/api/sales/invoices/${id}`)
      .set('Authorization', auth())
      .send({
        customerId: customers.domestic,
        items: [
          {
            description: 'Brake Pad',
            quantity: 1,
            unitPrice: 100,
            taxRate: 20,
          },
        ],
      })
      .expect(200);

    const invoice = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id },
    });
    expect(invoice.tax_case).toBe('DOMESTIC');
    expect(invoice.tax_case_evidence).toBeNull();
  });

  it('saves a tax case against the draft version and keeps an invalid VIES result', async () => {
    const id = await draftInvoice(customers.euCompany);
    const view = await request(http())
      .get(`/api/invoices/${id}/tax-case`)
      .set('Authorization', auth())
      .expect(200);
    const saved = await setTaxCase(id, {
      taxCase: 'REVERSE_CHARGE',
      viesResult: 'INVALID',
      viesCheckedOn: new Date().toISOString().slice(0, 10),
      expectedUpdatedAt: view.body.draftUpdatedAt,
    }).expect(200);
    expect(saved.body.viesResult).toBe('INVALID');
    const stale = await setTaxCase(id, {
      taxCase: 'DOMESTIC',
      expectedUpdatedAt: view.body.draftUpdatedAt,
    }).expect(409);
    expect(stale.body.code).toBe('INVOICE_DRAFT_VERSION_STALE');
    const refused = await finalize(id).expect(422);
    expect(refused.body.missingFields).toEqual(['vies_invalid']);

    // The version of the save is the one the next draft save builds on.
    await request(http())
      .patch(`/api/sales/invoices/${id}`)
      .set('Authorization', auth())
      .send({
        customerId: customers.euCompany,
        items: [
          {
            catalogItemId,
            description: 'Brake Pad',
            quantity: 1,
            unitPrice: 100,
            taxRate: 20,
          },
        ],
        notes: 'saved after the tax case',
        expectedUpdatedAt: saved.body.draftUpdatedAt,
      })
      .expect(200);
    await setTaxCase(id, confirmed('REVERSE_CHARGE')).expect(200);
    await finalize(id).expect(200);
  });

  it.each([
    ['a repair with parts', 'LABOR', 'REVERSE_CHARGE', 200],
    ['parts without fitting', null, 'REVERSE_CHARGE', 422],
    ['parts with a fee', 'FEE', 'REVERSE_CHARGE', 422],
    ['parts with a fee', 'FEE', 'IC_SUPPLY', 200],
  ] as const)(
    'decides %s on a workshop draft from the order (%s, %s)',
    async (_name, extraLine, taxCase, status) => {
      const vehicle = await tenantPrisma.vehicle.create({
        data: {
          tenant_id: tenant.tenantId,
          vin: `WVW${randomUUID().replace(/-/g, '').slice(0, 14).toUpperCase()}`,
          make: 'VW',
          model: 'Golf',
          year: 2022,
          customer_id: customers.euCompany,
        },
      });
      const post = (url: string, body: object) =>
        request(http()).post(url).set('Authorization', auth()).send(body);
      const patch = (url: string, body: object) =>
        request(http()).patch(url).set('Authorization', auth()).send(body);
      const order = await post('/api/workshop/orders', {
        customerId: customers.euCompany,
        vehicleId: vehicle.id,
        odometer: 50000,
        fuelLevel: 40,
      }).expect(201);
      const task = await post(`/api/workshop/orders/${order.body.id}/tasks`, {
        title: 'Brakes',
      }).expect(201);
      const taskUrl = `/api/workshop/orders/${order.body.id}/tasks/${task.body.id}`;
      const line = (type: 'PART' | 'LABOR' | 'FEE') => ({
        type,
        itemNo: `A-${type}`,
        description: type,
        qty: 1,
        unitPrice: 100,
      });
      await patch(`${taskUrl}/line-items`, {
        expectedLineItemsVersion: 0,
        items: [line('PART'), ...(extraLine ? [line(extraLine)] : [])],
      }).expect(200);
      await patch(taskUrl, {
        status: 'DONE',
        estimateOverrideReason: 'Synthetic approval',
      }).expect(200);
      const draft = await post('/api/invoices/drafts', {
        workshopOrderId: order.body.id,
      }).expect(201);

      await setTaxCase(draft.body.id, confirmed(taxCase)).expect(status);
      if (status !== 200) return;
      await patch(`/api/invoices/${draft.body.id}/issue`, {}).expect(200);
      const invoice = await tenantPrisma.invoice.findFirstOrThrow({
        where: { id: draft.body.id },
        include: { items: true },
      });
      expect(
        (invoice.snapshot as { items: { tax_rate: string }[] }).items.map(
          (item) => Number(item.tax_rate),
        ),
      ).toEqual([0, 0]);
    },
  );

  it('treats a sales order with a labour line as a service', async () => {
    const id = await draftInvoice(customers.euCompany, [
      {
        description: 'Fitting',
        quantity: 1,
        unit_price: 100,
        tax_rate: 20,
        is_labor: true,
      },
    ]);
    const view = await request(http())
      .get(`/api/invoices/${id}/tax-case`)
      .set('Authorization', auth())
      .expect(200);
    expect(view.body.suggestion).toBe('REVERSE_CHARGE');
    await setTaxCase(id, confirmed('IC_SUPPLY')).expect(422);
    await setTaxCase(id, confirmed('REVERSE_CHARGE')).expect(200);
    await finalize(id).expect(200);
  });

  it('names the tax case without an account and issues the invoice once its row is filled (AUT-4866)', async () => {
    const profileUrl = `/api/legal-entities/${entityId}/accounting-profile`;
    const loadProfile = async () =>
      (
        await request(http())
          .get(profileUrl)
          .set('Authorization', auth())
          .expect(200)
      ).body as {
        version: number;
        mapping_rules: { sourceCategoryKey: string }[];
        optional_source_categories: { key: string }[];
        mapping_readiness: { unmapped_categories: string[] };
      };
    const saveRules = async (rules: { sourceCategoryKey: string }[]) => {
      const { version } = await loadProfile();
      await request(http())
        .patch(profileUrl)
        .set('Authorization', auth())
        .send({ expectedVersion: version, mappingRules: rules })
        .expect(200);
    };
    const rowKey = taxCaseSourceCategoryKey('IC_SUPPLY');
    const all = (await loadProfile()).mapping_rules;

    await saveRules(all.filter((rule) => rule.sourceCategoryKey !== rowKey));
    const emptied = await loadProfile();
    expect(emptied.optional_source_categories.map((row) => row.key)).toContain(
      rowKey,
    );
    expect(emptied.mapping_readiness.unmapped_categories).not.toContain(rowKey);

    const id = await draftInvoice(customers.euCompany);
    await setTaxCase(id, confirmed('IC_SUPPLY')).expect(200);
    const refused = await finalize(id).expect(422);
    expect(refused.body).toMatchObject({
      code: 'ACCOUNTING_MAPPING_INCOMPLETE',
      params: { taxCase: 'IC_SUPPLY', legalEntityId: entityId },
    });

    await saveRules(all);
    await finalize(id).expect(200);
  });

  it('denies the recapitulative statement and tax case changes to a technician', async () => {
    const technician = await createMemberBearer(
      prisma,
      authService,
      tenant,
      TenantMemberRole.TECH,
    );
    await request(http())
      .get('/api/finance/recapitulative-statement')
      .query({ fromMonth: '1999-01', toMonth: '1999-01' })
      .set('Authorization', technician)
      .expect(403);
    await request(http())
      .put(`/api/invoices/${randomUUID()}/tax-case`)
      .set('Authorization', technician)
      .send({ taxCase: 'DOMESTIC' })
      .expect(403);
  });
});
