import { createE2eApp } from './helpers/e2e-suite.js';
import { createHash, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  DEFAULT_RZL_FORMAT_VERSION,
  RZL_SERIALIZER_RELEASE_ENV,
} from '../src/finance/accounting-profile/accounting-profile.codes.js';
import { RZL_FIBU_EURO_PUBLIC_FIELD_NAMES } from '../src/finance/accounting-export/rzl-format.constants.js';
import { FIXED_SOURCE_CATEGORY_KEYS } from '../src/finance/accounting-profile/accounting-profile.types.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import {
  buildDeMappingRules,
  closeFinancePeriod,
  openAccountingExportFinancePeriod,
} from './accounting-export-test-utils.js';
import { seedInvoiceReadyCustomer } from './invoice-snapshot-v2-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { backdateIssuedInvoice } from './invoice-date-test-utils.js';
import {
  approveDunningNotice,
  closedPastMonth,
  makeInvoiceDunnable,
} from './dunning-export-test-utils.js';
import { purgeTestDunningNotices } from './tenant-test-utils.js';
import {
  BMD_SERIALIZER_RELEASE_ENV,
  DEFAULT_BMD_AT_PROFILE_CODE,
  DEFAULT_BMD_FORMAT_VERSION,
} from '../src/finance/accounting-profile/bmd-profile.codes.js';

describe('RZL accounting export (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantPrisma: PrismaService;
  let authService: AuthService;
  let tenant: TestTenantResult;
  let authToken: string;
  let userId: string;
  let atEntityId: string;
  let atSiteId: string;
  let customerId: string;
  let catalogItemId: string;
  let previousReleaseFlag: string | undefined;

  const profileWhere = () => ({
    tenant_id_legal_entity_id: {
      tenant_id: tenant.tenantId,
      legal_entity_id: atEntityId,
    },
  });

  beforeAll(async () => {
    previousReleaseFlag = process.env[RZL_SERIALIZER_RELEASE_ENV];
    process.env[RZL_SERIALIZER_RELEASE_ENV] = 'true';

    app = await createE2eApp();

    prisma = app.get<PrismaService>(PrismaService);
    authService = app.get<AuthService>(AuthService);

    // Same reset as the DATEV export e2e: order and invoice numbers are unique
    // across tenants, so earlier runs must not leave numbers behind.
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

    tenant = await createTestTenant(prisma, 'aut350');
    tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    authToken = createTestAuthToken(authService, tenant);

    const user = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
      select: { id: true },
    });
    userId = user.id;

    const atEntity = await tenantPrisma.legalEntity.create({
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
    atEntityId = atEntity.id;

    const atSite = await tenantPrisma.site.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: atEntityId,
        code: 'AT-WIEN',
        name: 'Wien Branch',
        timezone: 'Europe/Vienna',
        holiday_country_iso: 'AT',
        is_active: true,
      },
    });
    atSiteId = atSite.id;

    await tenantPrisma.siteMembership.create({
      data: {
        tenant_id: tenant.tenantId,
        user_id: userId,
        site_id: atSiteId,
        is_active: true,
      },
    });
    await prisma.user.update({
      where: { id: userId },
      data: { active_site_id: atSiteId },
    });

    const revenueGroups = await tenantPrisma.revenueGroup.findMany({
      where: { tenant_id: tenant.tenantId },
      orderBy: { id: 'asc' },
    });
    await tenantPrisma.legalEntityAccountingProfile.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: atEntityId,
        profile_code: 'ACP-RZL-AT-EUR-1',
        format_version: DEFAULT_RZL_FORMAT_VERSION,
        chart: 'UGB',
        account_length: 4,
        fiscal_year_start_month: 1,
        default_debtor_account: '2000',
        mapping_rules: [
          ...buildDeMappingRules('20.00', revenueGroups),
          {
            sourceCategoryKey: FIXED_SOURCE_CATEGORY_KEYS.VEHICLE_MARGIN,
            sourceCategoryLabel: 'Vehicle margin scheme',
            taxMode: 'MARGIN_SCHEME',
            taxRate: '0.00',
            revenueAccount: '8400',
            taxTreatment: 'automatic',
          },
        ],
        serializer_params: {
          rzl: {
            firmNumber: 'FN-AT-1',
            costCenterLength: null,
            steuercodes: { vat20: '20', vat13: '13', vat10: '10' },
          },
        },
        is_enabled: false,
      },
    });

    const customer = await seedInvoiceReadyCustomer(prisma, tenant.tenantId);
    customerId = customer.id;

    const catalogItem = await tenantPrisma.catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `AUT350-${Date.now()}`,
        name: 'Brake Pad',
        cost_price: 20,
        retail_price: 40,
      },
    });
    catalogItemId = catalogItem.id;

    const location = await tenantPrisma.storageLocation.create({
      data: {
        tenant_id: tenant.tenantId,
        code: `LOC-AT-${atSiteId.slice(0, 8)}`,
        name: 'Warehouse',
        type: 'warehouse',
        site_id: atSiteId,
      },
    });
    await tenantPrisma.inventoryStock.create({
      data: {
        tenant_id: tenant.tenantId,
        catalog_item_id: catalogItemId,
        site_id: atSiteId,
        location_id: location.id,
        quantity_on_hand: 100,
      },
    });

    await openFinancePeriod();
  });

  afterAll(async () => {
    if (previousReleaseFlag === undefined) {
      delete process.env[RZL_SERIALIZER_RELEASE_ENV];
    } else {
      process.env[RZL_SERIALIZER_RELEASE_ENV] = previousReleaseFlag;
    }
    // Invoice numbers are unique across tenants, so this tenant's invoices must not outlive the suite.
    await purgeTestDunningNotices(prisma, tenant.tenantId);
    await tenantPrisma.invoiceItem.deleteMany();
    await tenantPrisma.invoice.deleteMany();
    await tenantPrisma.invoiceSequence.deleteMany();
    await teardownTestApp(app, prisma);
  });

  async function openFinancePeriod() {
    await openAccountingExportFinancePeriod(tenantPrisma, tenant.tenantId);
  }

  async function finalizeAtInvoice(
    quantity: number,
    unitPrice: number,
    invoiceDate: string,
  ) {
    const orderRes = await request(app.getHttpServer())
      .post('/api/sales-orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customer_id: customerId,
        items: [
          {
            catalog_item_id: catalogItemId,
            description: 'Brake Pad',
            quantity,
            unit_price: unitPrice,
            tax_rate: 20,
          },
        ],
      })
      .expect(201);

    await tenantPrisma.salesOrder.updateMany({
      where: { id: orderRes.body.id },
      data: { status: 'CONFIRMED' },
    });

    const invoiceResponse = await request(app.getHttpServer())
      .post(`/api/sales-orders/${orderRes.body.id}/create-invoice`)
      .set('Authorization', `Bearer ${authToken}`);
    if (invoiceResponse.status !== 201) {
      throw new Error(
        `AT create-invoice failed (${invoiceResponse.status}): ${JSON.stringify(invoiceResponse.body)}`,
      );
    }
    const invoiceRes = invoiceResponse;

    await tenantPrisma.invoice.updateMany({
      where: { id: invoiceRes.body.id },
      data: {
        site_id: atSiteId,
        legal_entity_id: atEntityId,
      },
    });

    const finalized = await request(app.getHttpServer())
      .put(`/api/sales/invoices/${invoiceRes.body.id}/finalize`)
      .set('Authorization', `Bearer ${authToken}`);

    if (finalized.status !== 200) {
      throw new Error(
        `AT invoice finalize failed (${finalized.status}): ${JSON.stringify(finalized.body)}`,
      );
    }
    await backdateIssuedInvoice(tenantPrisma, invoiceRes.body.id, invoiceDate);
    return finalized.body;
  }

  function previewRzlExport(dateFrom: string, dateTo: string) {
    return request(app.getHttpServer())
      .post('/api/finance/accounting-exports/preview')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ legalEntityId: atEntityId, dateFrom, dateTo });
  }

  function generateRzlExport(body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .post('/api/finance/accounting-exports')
      .set('Authorization', `Bearer ${authToken}`)
      .send(body);
  }

  function downloadRun(id: string) {
    return request(app.getHttpServer())
      .get(`/api/finance/accounting-exports/${id}/download`)
      .set('Authorization', `Bearer ${authToken}`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
  }

  it('RZ-01: keeps the RZL profile closed while the release flag is off', async () => {
    process.env[RZL_SERIALIZER_RELEASE_ENV] = 'false';
    await tenantPrisma.legalEntityAccountingProfile.update({
      where: profileWhere(),
      data: { is_enabled: false },
    });
    await finalizeAtInvoice(1, 100, '2026-11-08');
    await closeFinancePeriod(prisma, tenant.tenantId, '2026-11-30');

    const profile = await request(app.getHttpServer())
      .get(`/api/legal-entities/${atEntityId}/accounting-profile`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(profile.body.serializer_released).toBe(false);

    // Enabling is refused while the release flag is off.
    await request(app.getHttpServer())
      .patch(`/api/legal-entities/${atEntityId}/accounting-profile`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ expectedVersion: profile.body.version, isEnabled: true })
      .expect(400);

    // A profile that is already enabled (for example enabled before the flag was
    // turned off) can still be saved, but it cannot generate.
    await tenantPrisma.legalEntityAccountingProfile.update({
      where: profileWhere(),
      data: { is_enabled: true },
    });
    await request(app.getHttpServer())
      .patch(`/api/legal-entities/${atEntityId}/accounting-profile`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ expectedVersion: profile.body.version, isEnabled: true })
      .expect(200);

    const preview = await previewRzlExport('2026-11-01', '2026-11-30').expect(
      200,
    );
    expect(preview.body.canGenerate).toBe(false);

    const generated = await generateRzlExport({
      legalEntityId: atEntityId,
      dateFrom: '2026-11-01',
      dateTo: '2026-11-30',
      previewHash: preview.body.previewHash,
      profileVersion: preview.body.profileVersion,
      idempotencyKey: `rzl-closed-${randomUUID()}`,
      acknowledgeOverlap: true,
    }).expect(422);
    expect(generated.body.code ?? generated.body.message?.code).toBe(
      'EXPORT_PROFILE_DISABLED',
    );

    await tenantPrisma.legalEntityAccountingProfile.update({
      where: profileWhere(),
      data: { is_enabled: false },
    });
  });

  it('RZ-02: reports incomplete RZL configuration as global blockers', async () => {
    process.env[RZL_SERIALIZER_RELEASE_ENV] = 'true';
    const profile =
      await tenantPrisma.legalEntityAccountingProfile.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId, legal_entity_id: atEntityId },
      });
    await tenantPrisma.legalEntityAccountingProfile.update({
      where: profileWhere(),
      data: {
        is_enabled: true,
        serializer_params: {
          rzl: {
            firmNumber: 'FN-AT-1',
            costCenterLength: null,
            steuercodes: { vat20: '20', vat13: null, vat10: '10' },
          },
        },
      },
    });

    const preview = await previewRzlExport('2026-11-01', '2026-11-30').expect(
      200,
    );
    expect(preview.body.canGenerate).toBe(false);
    expect(preview.body.blockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'ACCOUNTING_MAPPING_INCOMPLETE',
          message: 'RZL export profile is incomplete: Steuercode for 13% VAT.',
        }),
      ]),
    );

    await tenantPrisma.legalEntityAccountingProfile.update({
      where: profileWhere(),
      data: { serializer_params: profile.serializer_params ?? {} },
    });
  });

  it('RZ-03: generates a released RZL run from frozen facts and replays identical bytes', async () => {
    process.env[RZL_SERIALIZER_RELEASE_ENV] = 'true';
    await openFinancePeriod();
    await tenantPrisma.legalEntityAccountingProfile.update({
      where: profileWhere(),
      data: {
        is_enabled: true,
        serializer_params: {
          rzl: {
            firmNumber: 'FN-AT-1',
            costCenterLength: null,
            steuercodes: { vat20: '20', vat13: '13', vat10: '10' },
          },
        },
      },
    });
    await finalizeAtInvoice(1, 100, '2028-06-12');
    await closeFinancePeriod(prisma, tenant.tenantId, '2028-06-30');

    const preview = await previewRzlExport('2028-06-01', '2028-06-30').expect(
      200,
    );
    expect(preview.body.canGenerate).toBe(true);
    expect(preview.body.blockers).toEqual([]);
    expect(preview.body.rowCount).toBe(1);

    const idempotencyKey = `rzl-${randomUUID()}`;
    const generated = await generateRzlExport({
      legalEntityId: atEntityId,
      dateFrom: '2028-06-01',
      dateTo: '2028-06-30',
      previewHash: preview.body.previewHash,
      profileVersion: preview.body.profileVersion,
      idempotencyKey,
      acknowledgeOverlap: true,
    }).expect(201);
    expect(generated.body.filename).toMatch(/^RZL_.*\.csv$/);

    const replay = await generateRzlExport({
      legalEntityId: atEntityId,
      dateFrom: '2028-06-01',
      dateTo: '2028-06-30',
      previewHash: preview.body.previewHash,
      profileVersion: preview.body.profileVersion,
      idempotencyKey,
      acknowledgeOverlap: true,
    }).expect(201);
    expect(replay.body.id).toBe(generated.body.id);

    const first = await downloadRun(generated.body.id);
    const second = await downloadRun(generated.body.id);
    expect(first.body.equals(second.body)).toBe(true);
    expect(
      createHash('sha256')
        .update(first.body as Buffer)
        .digest('hex'),
    ).toBe(generated.body.sha256);

    const csv = (first.body as Buffer).toString('latin1');
    // Euro-Version: no header row, a debtor line and a counter line of 41 fields.
    const [debtor, revenue] = csv.split('\r\n').map((line) => line.split(';'));
    expect([debtor.length, revenue.length]).toEqual([41, 41]);
    expect([debtor[0], debtor[1], debtor[6], debtor[19]]).toEqual([
      '2000',
      '8400',
      '120,00',
      '1',
    ]);
    expect([revenue[0], revenue[7], revenue[8], revenue[16]]).toEqual([
      '8400',
      '100,00',
      '20,00',
      '20',
    ]);
    expect(csv.endsWith('\r\n')).toBe(true);
    // Belegkreis of the sales ledger on both lines.
    expect([debtor[13], revenue[13]]).toEqual(['AR', 'AR']);

    await tenantPrisma.legalEntityAccountingProfile.update({
      where: profileWhere(),
      data: { is_enabled: false },
    });
  });

  it('RZ-05: keeps completed export bytes when live profile settings change', async () => {
    process.env[RZL_SERIALIZER_RELEASE_ENV] = 'true';
    await openFinancePeriod();
    await tenantPrisma.legalEntityAccountingProfile.update({
      where: profileWhere(),
      data: {
        is_enabled: true,
        serializer_params: {
          rzl: {
            firmNumber: 'FN-AT-1',
            costCenterLength: null,
            steuercodes: { vat20: '20', vat13: '13', vat10: '10' },
          },
        },
      },
    });
    await finalizeAtInvoice(1, 100, '2029-03-10');
    await closeFinancePeriod(prisma, tenant.tenantId, '2029-03-31');

    const preview = await previewRzlExport('2029-03-01', '2029-03-31').expect(
      200,
    );
    const generated = await generateRzlExport({
      legalEntityId: atEntityId,
      dateFrom: '2029-03-01',
      dateTo: '2029-03-31',
      previewHash: preview.body.previewHash,
      profileVersion: preview.body.profileVersion,
      idempotencyKey: `rzl-frozen-${randomUUID()}`,
      acknowledgeOverlap: true,
    }).expect(201);

    const beforeMutation = await downloadRun(generated.body.id);

    await tenantPrisma.legalEntityAccountingProfile.update({
      where: profileWhere(),
      data: {
        serializer_params: {
          rzl: {
            firmNumber: 'FN-CHANGED',
            costCenterLength: null,
            steuercodes: { vat20: '99', vat13: '88', vat10: '77' },
          },
        },
      },
    });

    const afterMutation = await downloadRun(generated.body.id);
    expect(afterMutation.body.equals(beforeMutation.body)).toBe(true);
    expect(
      createHash('sha256')
        .update(afterMutation.body as Buffer)
        .digest('hex'),
    ).toBe(generated.body.sha256);

    await tenantPrisma.legalEntityAccountingProfile.update({
      where: profileWhere(),
      data: { is_enabled: false },
    });
  });

  // Dates are built from the day number, not typed as literals (e2e date guard).
  const august = (day: number) =>
    new Date(Date.UTC(2028, 7, day)).toISOString().slice(0, 10);

  it('RZ-03b: leaves a cancelled invoice out of the RZL run and still generates (AUT-2876)', async () => {
    process.env[RZL_SERIALIZER_RELEASE_ENV] = 'true';
    await openFinancePeriod();
    await tenantPrisma.legalEntityAccountingProfile.update({
      where: profileWhere(),
      data: {
        is_enabled: true,
        serializer_params: {
          rzl: {
            firmNumber: 'FN-AT-1',
            costCenterLength: null,
            steuercodes: { vat20: '20', vat13: '13', vat10: '10' },
          },
        },
      },
    });
    await finalizeAtInvoice(1, 100, august(12));
    const cancelled = await finalizeAtInvoice(1, 250, august(13));
    await closeFinancePeriod(prisma, tenant.tenantId, august(31));
    await tenantPrisma.invoice.updateMany({
      where: { id: cancelled.id },
      data: { status: 'CANCELLED' },
    });

    const preview = await previewRzlExport(august(1), august(31)).expect(200);
    expect(preview.body.blockers).toEqual([]);
    expect(preview.body.canGenerate).toBe(true);
    expect(preview.body.rowCount).toBe(1);
    expect(preview.body.leftOut).toMatchObject({
      documentCount: 1,
      documents: [{ id: cancelled.id, code: 'CANCELLED_DOCUMENT' }],
    });

    // AUT-2877: documents in the file plus left-out documents equal the readiness count.
    const readiness = await request(app.getHttpServer())
      .get('/api/finance/accounting-export-readiness')
      .query({
        legalEntityId: atEntityId,
        dateFrom: august(1),
        dateTo: august(31),
      })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(readiness.body.summary.documentCount).toBe(
      preview.body.documentCount + preview.body.leftOut.documentCount,
    );

    const generated = await generateRzlExport({
      legalEntityId: atEntityId,
      dateFrom: august(1),
      dateTo: august(31),
      previewHash: preview.body.previewHash,
      profileVersion: preview.body.profileVersion,
      idempotencyKey: `rzl-left-out-${randomUUID()}`,
      acknowledgeOverlap: true,
    }).expect(201);
    expect(generated.body.leftOutCount).toBe(1);

    await tenantPrisma.legalEntityAccountingProfile.update({
      where: profileWhere(),
      data: { is_enabled: false },
    });
  });

  it('RZ-03d: books a positive and a negative rounding on the rounding account saved in the profile (AUT-2898)', async () => {
    process.env[RZL_SERIALIZER_RELEASE_ENV] = 'true';
    await openFinancePeriod();
    await tenantPrisma.legalEntityAccountingProfile.update({
      where: profileWhere(),
      data: {
        is_enabled: true,
        serializer_params: {
          rzl: {
            firmNumber: 'FN-AT-1',
            costCenterLength: null,
            steuercodes: { vat20: '20', vat13: '13', vat10: '10' },
          },
        },
      },
    });
    const september = (day: number) =>
      new Date(Date.UTC(2028, 8, day)).toISOString().slice(0, 10);
    // Gross-entered workshop prices freeze a rounding amount; set it on the issued rows.
    for (const [day, rounding, payable] of [
      [12, '0.01', '120.01'],
      [13, '-0.01', '119.99'],
    ] as const) {
      const { id } = await finalizeAtInvoice(1, 100, september(day));
      const invoice = await tenantPrisma.invoice.findFirstOrThrow({
        where: { id },
      });
      await tenantPrisma.invoice.update({
        where: { id },
        data: {
          snapshot: {
            ...(invoice.snapshot as Prisma.InputJsonObject),
            rounding_amount: rounding,
            total_gross: payable,
          },
        },
      });
    }
    await closeFinancePeriod(prisma, tenant.tenantId, september(30));

    const blocked = await previewRzlExport(september(1), september(30)).expect(
      200,
    );
    expect(
      blocked.body.blockers.map((entry: { code: string }) => entry.code),
    ).toEqual(['ROUNDING_ACCOUNT_MISSING', 'ROUNDING_ACCOUNT_MISSING']);

    const current = await request(app.getHttpServer())
      .get(`/api/legal-entities/${atEntityId}/accounting-profile`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/legal-entities/${atEntityId}/accounting-profile`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expectedVersion: current.body.version,
        serializerParams: {
          roundingAccount: '4900',
          roundingSteuercode: '0',
        },
      })
      .expect(200);

    const preview = await previewRzlExport(september(1), september(30)).expect(
      200,
    );
    expect(preview.body.blockers).toEqual([]);
    const generated = await generateRzlExport({
      legalEntityId: atEntityId,
      dateFrom: september(1),
      dateTo: september(30),
      previewHash: preview.body.previewHash,
      profileVersion: preview.body.profileVersion,
      idempotencyKey: `rzl-rounding-${randomUUID()}`,
      acknowledgeOverlap: true,
    }).expect(201);

    const csv = (
      (await downloadRun(generated.body.id)).body as Buffer
    ).toString('latin1');
    const lines = csv.split('\r\n').map((line) => line.split(';'));
    // Rounding lines of the split bookings: Soll, Haben and USt-Schluessel on account 4900.
    expect(
      lines
        .filter((fields) => fields[0] === '4900')
        .map((fields) => [fields[6], fields[7], fields[16]])
        .sort(),
    ).toEqual([
      ['0,00', '0,01', '0'],
      ['0,01', '0,00', '0'],
    ]);
    expect(lines.some((f) => f[0] === '8400' && f[8] === '20,00')).toBe(true);

    await tenantPrisma.legalEntityAccountingProfile.update({
      where: profileWhere(),
      data: { is_enabled: false },
    });
  });

  it.each([
    ['ZT;104b', 'ZT-104b'],
    ['-105b', '105b'],
    ['ZT\u2192106', 'ZT-106'],
  ])(
    'RZ-03c: exports a posted vendor bill numbered %s as %s and names both in the preview (AUT-4884)',
    async (vendorInvoiceNumber, numberInFile) => {
      process.env[RZL_SERIALIZER_RELEASE_ENV] = 'true';
      await openFinancePeriod();
      await tenantPrisma.legalEntityAccountingProfile.update({
        where: profileWhere(),
        data: {
          is_enabled: true,
          serializer_params: {
            purchaseExpenseAccount: '4000',
            rzl: {
              firmNumber: 'FN-AT-1',
              costCenterLength: null,
              steuercodes: { vat20: '20', vat13: '13', vat10: '10' },
            },
          },
        },
      });
      const vendor = await tenantPrisma.vendor.create({
        data: {
          tenant_id: tenant.tenantId,
          name: 'Teile GmbH',
          email: `vendor-${randomUUID()}@example.com`,
          account_number: '70001',
        },
      });
      const order = await tenantPrisma.purchaseOrder.create({
        data: {
          tenant_id: tenant.tenantId,
          vendor_id: vendor.id,
          site_id: atSiteId,
          order_number: `PO-${randomUUID().slice(0, 8)}`,
          status: 'COMPLETED',
          items: {
            create: {
              tenant_id: tenant.tenantId,
              catalog_item_id: catalogItemId,
              quantity: 1,
              quantity_received: 1,
              unit_cost: 100,
            },
          },
        },
        include: { items: true },
      });
      const bill = await tenantPrisma.purchaseInvoice.create({
        data: {
          tenant_id: tenant.tenantId,
          vendor_id: vendor.id,
          vendor_invoice_number: vendorInvoiceNumber,
          status: 'POSTED',
          invoice_date: new Date(`${august(14)}T12:00:00.000Z`),
          due_date: new Date(`${august(28)}T12:00:00.000Z`),
          total_amount: 120,
          lines: {
            create: {
              tenant_id: tenant.tenantId,
              purchase_order_item_id: order.items[0].id,
              description: 'Brake Pad',
              quantity: 1,
              unit_price: 100,
              tax_rate: 20,
              line_total: 120,
            },
          },
        },
      });

      await closeFinancePeriod(prisma, tenant.tenantId, august(31));

      try {
        const preview = await previewRzlExport(august(1), august(31)).expect(
          200,
        );
        expect(preview.body.blockers).toEqual([]);
        expect(preview.body.canGenerate).toBe(true);
        expect(preview.body.rewrittenNumbers).toEqual([
          { number: vendorInvoiceNumber, numberInFile },
        ]);

        const generated = await generateRzlExport({
          legalEntityId: atEntityId,
          dateFrom: august(1),
          dateTo: august(31),
          previewHash: preview.body.previewHash,
          profileVersion: preview.body.profileVersion,
          idempotencyKey: `rzl-purchase-number-${randomUUID()}`,
          acknowledgeOverlap: true,
        }).expect(201);
        const csv = (
          (await downloadRun(generated.body.id)).body as Buffer
        ).toString('latin1');
        const lines = csv
          .trimEnd()
          .split('\r\n')
          .map((line) => line.split(';'))
          .filter((fields) => fields.includes(`ER ${numberInFile}`));
        expect(lines).toHaveLength(2);
        for (const fields of lines) {
          expect(fields).toHaveLength(RZL_FIBU_EURO_PUBLIC_FIELD_NAMES.length);
          expect(fields).toContain(numberInFile);
        }
      } finally {
        await tenantPrisma.purchaseInvoiceLine.deleteMany({
          where: { purchase_invoice_id: bill.id },
        });
        await tenantPrisma.purchaseInvoice.deleteMany({
          where: { id: bill.id },
        });
        await tenantPrisma.purchaseOrderItem.deleteMany({
          where: { purchase_order_id: order.id },
        });
        await tenantPrisma.purchaseOrder.deleteMany({
          where: { id: order.id },
        });
        await tenantPrisma.vendor.deleteMany({ where: { id: vendor.id } });
        await tenantPrisma.legalEntityAccountingProfile.update({
          where: profileWhere(),
          data: { is_enabled: false },
        });
      }
    },
  );

  it('RZ-04: refuses to save an enabled RZL profile whose firm number the file cannot carry', async () => {
    process.env[RZL_SERIALIZER_RELEASE_ENV] = 'true';
    await tenantPrisma.legalEntityAccountingProfile.update({
      where: profileWhere(),
      data: { is_enabled: true },
    });
    const current = await request(app.getHttpServer())
      .get(`/api/legal-entities/${atEntityId}/accounting-profile`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const saved = await request(app.getHttpServer())
      .patch(`/api/legal-entities/${atEntityId}/accounting-profile`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expectedVersion: current.body.version,
        isEnabled: true,
        serializerParams: {
          rzl: {
            firmNumber: 'FN;AT-1',
            costCenterLength: null,
            steuercodes: { vat20: '20', vat13: '13', vat10: '10' },
          },
        },
      })
      .expect(400);
    expect(JSON.stringify(saved.body)).toContain(
      'RZL export configuration is incomplete: firm_number',
    );

    await tenantPrisma.legalEntityAccountingProfile.update({
      where: profileWhere(),
      data: { is_enabled: false },
    });
  });

  it('AUT-1082: the RZL and BMD files are byte-identical before and after a dunning approval', async () => {
    const { invoiceDay, dateFrom, dateTo } = closedPastMonth();
    await openFinancePeriod();
    const invoice = await finalizeAtInvoice(1, 100, invoiceDay);
    await makeInvoiceDunnable(tenantPrisma, {
      tenantId: tenant.tenantId,
      invoiceId: invoice.id,
      invoiceDay,
    });
    await closeFinancePeriod(prisma, tenant.tenantId, dateTo);
    const previousBmdFlag = process.env[BMD_SERIALIZER_RELEASE_ENV];
    process.env[BMD_SERIALIZER_RELEASE_ENV] = 'true';
    process.env[RZL_SERIALIZER_RELEASE_ENV] = 'true';
    const rzl =
      await tenantPrisma.legalEntityAccountingProfile.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId, legal_entity_id: atEntityId },
      });
    await tenantPrisma.legalEntityAccountingProfile.update({
      where: profileWhere(),
      data: { is_enabled: true },
    });

    const exportFile = async () => {
      const preview = await previewRzlExport(dateFrom, dateTo).expect(200);
      const run = await generateRzlExport({
        legalEntityId: atEntityId,
        dateFrom,
        dateTo,
        previewHash: preview.body.previewHash,
        profileVersion: preview.body.profileVersion,
        idempotencyKey: `dun-${randomUUID()}`,
        acknowledgeOverlap: true,
      }).expect(201);
      const file = (await downloadRun(run.body.id)).body as Buffer;
      // A period is only written again after its run was taken back (AUT-4672).
      await request(app.getHttpServer())
        .post(`/api/finance/accounting-exports/${run.body.id}/withdraw`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ reason: 'NOT_IMPORTED' })
        .expect(200);
      // Only the file's own creation timestamp differs between two runs.
      return file.toString('latin1').replace(/\d{14,17}/g, '<created>');
    };
    const useBmd = () =>
      tenantPrisma.legalEntityAccountingProfile.update({
        where: profileWhere(),
        data: {
          profile_code: DEFAULT_BMD_AT_PROFILE_CODE,
          format_version: DEFAULT_BMD_FORMAT_VERSION,
          serializer_params: {
            bmd: { steuercodes: { vat20: '20', vat13: '13', vat10: '10' } },
          },
        },
      });

    try {
      const rzlBefore = await exportFile();
      await useBmd();
      const bmdBefore = await exportFile();

      await approveDunningNotice(app, {
        authToken,
        legalEntityId: atEntityId,
        invoiceId: invoice.id,
      });

      expect(await exportFile()).toBe(bmdBefore);
      await tenantPrisma.legalEntityAccountingProfile.update({
        where: profileWhere(),
        data: {
          profile_code: rzl.profile_code,
          format_version: rzl.format_version,
          serializer_params: rzl.serializer_params ?? {},
        },
      });
      expect(await exportFile()).toBe(rzlBefore);
    } finally {
      if (previousBmdFlag === undefined) {
        delete process.env[BMD_SERIALIZER_RELEASE_ENV];
      } else {
        process.env[BMD_SERIALIZER_RELEASE_ENV] = previousBmdFlag;
      }
    }
  });

  it('AUT-3274: books the two cost types of one bill on two accounts, the supplier default without a choice', async () => {
    await openFinancePeriod();
    // Two years back: no other test of this suite puts records into that month.
    const month = new Date();
    month.setUTCDate(1);
    month.setUTCFullYear(month.getUTCFullYear() - 2);
    const prefix = month.toISOString().slice(0, 7);
    const dateFrom = `${prefix}-01`;
    const dateTo = `${prefix}-28`;
    const api = () => request(app.getHttpServer());
    const auth = `Bearer ${authToken}`;

    const stored = await api()
      .get(`/api/legal-entities/${atEntityId}/accounting-profile`)
      .set('Authorization', auth)
      .expect(200);
    await api()
      .patch(`/api/legal-entities/${atEntityId}/accounting-profile`)
      .set('Authorization', auth)
      .send({
        expectedVersion: stored.body.version,
        isEnabled: true,
        serializerParams: {
          purchaseExpenseAccount: '5000',
          purchaseCostTypeAccounts: { RENT: '7400', ENERGY: '7200' },
          rzl: {
            firmNumber: 'FN-AT-1',
            steuercodes: { vat20: '20', vat13: '13', vat10: '10' },
          },
        },
      })
      .expect(200);

    const vendor = await tenantPrisma.vendor.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Vermieter AUT-3274',
        account_number: '33274',
      },
    });
    await api()
      .put(`/api/vendors/${vendor.id}`)
      .set('Authorization', auth)
      .send({ defaultCostType: 'RENT' })
      .expect(200);

    const created = await api()
      .post('/api/purchase-invoices')
      .set('Authorization', auth)
      .send({
        vendorId: vendor.id,
        legalEntityId: atEntityId,
        vendorInvoiceNumber: 'MIETE-3274',
        invoiceDate: `${prefix}-05`,
        dueDate: dateTo,
        items: [
          { description: 'Miete', quantity: 1, unitPrice: 900 },
          {
            description: 'Strom',
            quantity: 1,
            unitPrice: 100,
            costType: 'ENERGY',
          },
          {
            description: 'Sonstiges ohne Kostenart',
            quantity: 1,
            unitPrice: 10,
            costType: null,
          },
        ],
      })
      .expect(201);
    await api()
      .patch(`/api/purchase-invoices/${created.body.id}/post`)
      .set('Authorization', auth)
      .send({})
      .expect(200);
    await closeFinancePeriod(prisma, tenant.tenantId, dateTo);

    const preview = await previewRzlExport(dateFrom, dateTo).expect(200);
    const run = await generateRzlExport({
      legalEntityId: atEntityId,
      dateFrom,
      dateTo,
      previewHash: preview.body.previewHash,
      profileVersion: preview.body.profileVersion,
      idempotencyKey: `rzl-aut3274-${randomUUID()}`,
      acknowledgeOverlap: true,
    }).expect(201);

    const file = (await downloadRun(run.body.id)).body as Buffer;
    const rows = file
      .toString('latin1')
      .split('\r\n')
      .filter((row) => row.includes('MIETE-3274'));
    // Split booking: the creditor total, then one line per expense account.
    const fields = rows.map((row) => row.split(';'));
    expect(fields.map((f) => f[19])).toEqual(['4', '3', '3', '3']);
    expect(
      fields
        .slice(1)
        .map((f) => f[0])
        .sort(),
    ).toEqual(['5000', '7200', '7400']);
  });
});
