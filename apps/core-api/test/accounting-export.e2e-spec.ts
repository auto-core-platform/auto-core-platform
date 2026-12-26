import { StockAdjustmentReason } from '@prisma/client';
import { createE2eApp } from './helpers/e2e-suite.js';
import { createHash, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestUsers,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
  purgeTestDunningNotices,
} from './tenant-test-utils.js';
import {
  approveDunningNotice,
  closedPastMonth,
  makeInvoiceDunnable,
} from './dunning-export-test-utils.js';
import {
  closeFinancePeriod,
  createAccountingExportInvoice,
  openAccountingExportFinancePeriod,
  seedDeAccountingExportProfile,
} from './accounting-export-test-utils.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { decodeDatevCsv } from '../src/finance/accounting-export/datev-csv.util.js';
import { DATEV_BUCHUNGSSTAPEL_COLUMN_COUNT } from '../src/finance/accounting-export/datev-format.constants.js';

// AUT-2596: stock bookings need both accounts, otherwise the export blocks them.
const STOCK_ACCOUNT_PARAMS = {
  stockAdjustmentAccount: '3200',
  stockAdjustmentStockAccount: '1100',
};

describe('Accounting export (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantPrisma: PrismaService;
  let authService: AuthService;
  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;
  let authTokenA: string;
  let authTokenB: string;
  let deEntityId: string;
  let deEntity2Id: string;
  let deSiteId: string;
  let deSite2Id: string;
  let deEntity2SiteId: string;
  let atSiteId: string;
  let customerId: string;
  let catalogItemId: string;
  let userId: string;
  const accountingUserIds: string[] = [];

  beforeAll(async () => {
    // QA sees GlobalExceptionFilter. Without it the raw exception code reaches the
    // client even when the code is missing from the allowlist.
    app = await createE2eApp(undefined, { productionErrorFilter: true });

    prisma = app.get<PrismaService>(PrismaService);
    authService = app.get<AuthService>(AuthService);

    tenantA = await createTestTenant(prisma, 'aut307a');
    tenantB = await createTestTenant(prisma, 'aut307b');
    tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    authTokenA = createTestAuthToken(authService, tenantA);
    authTokenB = createTestAuthToken(authService, tenantB);
    atSiteId = await resolveTestMainSiteId(prisma, tenantA.tenantId);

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

    const deEntity2 = await tenantPrisma.legalEntity.create({
      data: {
        tenant_id: tenantA.tenantId,
        name: 'Hamburg Motors GmbH',
        country_iso: 'DE',
        is_active: true,
        address_street: 'Speicherstadt 1',
        address_zip: '20457',
        address_city: 'Hamburg',
        tax_number: '27/010/54321',
        payment_terms_days: 14,
        payment_terms_text: 'Zahlbar innerhalb von 14 Tagen.',
      },
    });
    deEntity2Id = deEntity2.id;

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

    const deSite2 = await tenantPrisma.site.create({
      data: {
        tenant_id: tenantA.tenantId,
        legal_entity_id: deEntityId,
        code: 'DE-HAM',
        name: 'Hamburg Branch',
        timezone: 'Europe/Berlin',
        holiday_country_iso: 'DE',
        is_active: true,
      },
    });
    deSite2Id = deSite2.id;

    const deSiteEntity2 = await tenantPrisma.site.create({
      data: {
        tenant_id: tenantA.tenantId,
        legal_entity_id: deEntity2Id,
        code: 'DE-HH',
        name: 'Hamburg Entity Site',
        timezone: 'Europe/Berlin',
        holiday_country_iso: 'DE',
        is_active: true,
      },
    });
    deEntity2SiteId = deSiteEntity2.id;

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
    await tenantPrisma.siteMembership.create({
      data: {
        tenant_id: tenantA.tenantId,
        user_id: userId,
        site_id: deSiteEntity2.id,
        is_active: true,
      },
    });
    await prisma.user.update({
      where: { id: userId },
      data: { active_site_id: deSiteId },
    });

    await seedDeAccountingExportProfile(prisma, tenantA.tenantId, deEntityId, {
      isEnabled: true,
      serializerParams: STOCK_ACCOUNT_PARAMS,
    });
    await seedDeAccountingExportProfile(prisma, tenantA.tenantId, deEntity2Id, {
      isEnabled: true,
      serializerParams: STOCK_ACCOUNT_PARAMS,
    });
    await seedReadySellerAndAccountingProfile(prisma, tenantA.tenantId);

    const customer = await seedInvoiceReadyCustomer(prisma, tenantA.tenantId);
    customerId = customer.id;

    const catalogItem = await tenantPrisma.catalogItem.create({
      data: {
        tenant_id: tenantA.tenantId,
        sku: `AUT307-${Date.now()}`,
        name: 'Brake Disc',
        cost_price: 20,
        retail_price: 40,
      },
    });
    catalogItemId = catalogItem.id;

    for (const siteId of [deSiteId, deSite2Id, deEntity2SiteId]) {
      const location = await tenantPrisma.storageLocation.create({
        data: {
          tenant_id: tenantA.tenantId,
          code: `LOC-${siteId.slice(0, 8)}`,
          name: 'Warehouse',
          type: 'warehouse',
          site_id: siteId,
        },
      });
      await tenantPrisma.inventoryStock.create({
        data: {
          tenant_id: tenantA.tenantId,
          catalog_item_id: catalogItemId,
          site_id: siteId,
          location_id: location.id,
          quantity_on_hand: 100,
        },
      });
    }

    await openFinancePeriod();
  });

  afterAll(async () => {
    await purgeTestDunningNotices(prisma, tenantA.tenantId);
    await tenantPrisma.accountingExport.deleteMany();
    await tenantPrisma.creditNoteItem.deleteMany();
    await tenantPrisma.creditNote.deleteMany();
    await tenantPrisma.creditNoteSequence.deleteMany();
    await tenantPrisma.invoiceItem.deleteMany();
    await tenantPrisma.invoice.deleteMany();
    await tenantPrisma.invoiceSequence.deleteMany();
    await tenantPrisma.salesOrderItem.deleteMany();
    await tenantPrisma.salesOrder.deleteMany();
    await cleanupTestUsers(prisma, accountingUserIds);
    await teardownTestApp(app, prisma);
  });

  async function finalizeSalesInvoice(
    quantity = 1,
    unitPrice = 100,
    invoiceDate = '2026-01-15',
    siteId = deSiteId,
    lineCount = 1,
  ) {
    await prisma.user.update({
      where: { id: userId },
      data: { active_site_id: siteId },
    });

    return createAccountingExportInvoice(
      { app, tenantPrisma, authToken: authTokenA, customerId, catalogItemId },
      {
        quantity,
        unitPrice,
        invoiceDate,
        siteId,
        legalEntityId: siteId === deEntity2SiteId ? deEntity2Id : deEntityId,
        lineCount,
      },
    );
  }

  function previewExport(body: Record<string, unknown>, token = authTokenA) {
    return request(app.getHttpServer())
      .post('/api/finance/accounting-exports/preview')
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }

  function generateExport(body: Record<string, unknown>, token = authTokenA) {
    return request(app.getHttpServer())
      .post('/api/finance/accounting-exports')
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }

  function downloadExport(exportId: string, token = authTokenA) {
    return request(app.getHttpServer())
      .get(`/api/finance/accounting-exports/${exportId}/download`)
      .set('Authorization', `Bearer ${token}`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
  }

  async function seedAccountingMemberToken(): Promise<string> {
    const unique = randomUUID();
    const firebaseUid = `e2e-user-aut1289-acc-${unique}`;
    const email = `aut1289-acc-${unique}@example.com`;
    const member = await prisma.user.create({
      data: {
        firebaseUid,
        email,
        active_tenant_id: tenantA.tenantId,
        active_site_id: deSiteId,
        memberships: {
          create: {
            tenant_id: tenantA.tenantId,
            role: 'ACCOUNTING',
            is_active: true,
          },
        },
      },
      select: { id: true },
    });
    accountingUserIds.push(member.id);
    for (const siteId of [deSiteId, deEntity2SiteId]) {
      await tenantPrisma.siteMembership.create({
        data: {
          tenant_id: tenantA.tenantId,
          user_id: member.id,
          site_id: siteId,
          is_active: true,
        },
      });
    }
    return createTestAuthToken(authService, {
      ...tenantA,
      firebaseUid,
      email,
      role: 'ACCOUNTING',
    });
  }

  function openFinancePeriod() {
    return openAccountingExportFinancePeriod(tenantPrisma, tenantA.tenantId);
  }

  async function bookValuedAdjustment(input: {
    quantity: string;
    costBasis: string;
    createdAt: string;
    reason?: StockAdjustmentReason;
  }) {
    const location = await tenantPrisma.storageLocation.findFirstOrThrow({
      where: { site_id: deSiteId },
      select: { id: true },
    });
    return tenantPrisma.inventoryTransaction.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: deSiteId,
        item_id: catalogItemId,
        location_id: location.id,
        quantity: input.quantity,
        type: 'ADJUSTMENT',
        cost_basis: input.costBasis,
        reason: input.reason ?? StockAdjustmentReason.INVENTORY_COUNT,
        createdAt: new Date(input.createdAt),
      },
    });
  }

  // AUT-2596: booking texts carry no ids, so lines are found by their document number.
  function bvNumber(tx: { seq: bigint }) {
    return `"BV-${tx.seq}"`;
  }

  /** AUT-4672: a period is only written again after its runs were taken back. */
  async function takeBackRuns(month: string) {
    const runs = await tenantPrisma.accountingExport.findMany({
      where: {
        tenant_id: tenantA.tenantId,
        date_from: { gte: new Date(`${month}-01T00:00:00.000Z`) },
        withdrawn_at: null,
      },
      orderBy: { createdAt: 'desc' },
    });
    for (const run of runs.filter((row) =>
      row.date_from.toISOString().startsWith(month),
    )) {
      await request(app.getHttpServer())
        .post(`/api/finance/accounting-exports/${run.id}/withdraw`)
        .set('Authorization', `Bearer ${authTokenA}`)
        .send({ reason: 'NOT_IMPORTED' })
        .expect(200);
    }
  }

  async function createDraftCredit(invoiceId: string, creditDate: string) {
    const draft = await request(app.getHttpServer())
      .post(`/api/invoices/${invoiceId}/credit-notes`)
      .set('Authorization', `Bearer ${authTokenA}`)
      .send({
        date: creditDate,
        reason: 'Customer return',
        mode: 'FULL',
      })
      .expect(201);

    await tenantPrisma.creditNote.updateMany({
      where: { id: draft.body.id },
      data: { date: new Date(`${creditDate}T12:00:00.000Z`) },
    });

    return draft.body;
  }

  async function finalizeCredit(creditNoteId: string) {
    return request(app.getHttpServer())
      .post(`/api/credit-notes/${creditNoteId}/finalize`)
      .set('Authorization', `Bearer ${authTokenA}`)
      .send({
        expectedVersion: 1,
        idempotencyKey: `credit-${randomUUID()}`,
      })
      .expect(201);
  }

  it('EX-01: exports entities separately, blocks cross-tenant and incomplete scope', async () => {
    await openFinancePeriod();
    await finalizeSalesInvoice(1, 100, '2026-01-15', deSiteId);
    await finalizeSalesInvoice(1, 80, '2026-01-16', deEntity2SiteId);
    await closeFinancePeriod(prisma, tenantA.tenantId, '2026-01-31');

    const berlinPreview = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2026-01-01',
      dateTo: '2026-01-31',
    }).expect(200);
    expect(berlinPreview.body.documentCount).toBe(1);

    const hamburgPreview = await previewExport({
      legalEntityId: deEntity2Id,
      dateFrom: '2026-01-01',
      dateTo: '2026-01-31',
    }).expect(200);
    expect(hamburgPreview.body.documentCount).toBe(1);

    await request(app.getHttpServer())
      .post('/api/finance/accounting-exports/preview')
      .set('Authorization', `Bearer ${authTokenB}`)
      .send({
        legalEntityId: deEntityId,
        dateFrom: '2026-01-01',
        dateTo: '2026-01-31',
      })
      .expect(404);

    await openFinancePeriod();
    const februaryInvoice = await finalizeSalesInvoice(
      1,
      60,
      '2026-02-10',
      deSiteId,
    );
    await tenantPrisma.invoice.updateMany({
      where: { id: februaryInvoice.id },
      data: { site_id: deSite2Id },
    });
    await closeFinancePeriod(prisma, tenantA.tenantId, '2026-02-28');

    const incompleteScope = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2026-02-01',
      dateTo: '2026-02-28',
    }).expect(403);

    expect(incompleteScope.body.code).toBe('EXPORT_SCOPE_INCOMPLETE');
    expect(incompleteScope.body.documentCount).toBeUndefined();
    expect(incompleteScope.body.totals).toBeUndefined();
  });

  it('EX-01b: blocks preview when cancelled invoice is on an unauthorized site', async () => {
    await openFinancePeriod();
    const invoice = await finalizeSalesInvoice(1, 40, '2026-07-05', deSiteId);
    await tenantPrisma.invoice.updateMany({
      where: { id: invoice.id },
      data: { status: 'CANCELLED', site_id: deSite2Id },
    });
    await closeFinancePeriod(prisma, tenantA.tenantId, '2026-07-31');

    const response = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2026-07-01',
      dateTo: '2026-07-31',
    }).expect(403);

    expect(response.body.code).toBe('EXPORT_SCOPE_INCOMPLETE');
    expect(response.body.blockers).toBeUndefined();
  });

  it('EX-02: includes invoices on dateTo and keeps credits in their own period', async () => {
    await openFinancePeriod();
    const invoice = await finalizeSalesInvoice(1, 100, '2026-08-31');
    const draftCredit = await createDraftCredit(invoice.id, '2026-09-15');
    await finalizeCredit(draftCredit.id);
    await closeFinancePeriod(prisma, tenantA.tenantId, '2026-09-30');

    const augustPreview = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2026-08-01',
      dateTo: '2026-08-31',
    }).expect(200);

    expect(augustPreview.body.documentCount).toBe(1);
    expect(augustPreview.body.rowCount).toBeGreaterThan(0);

    const septemberPreview = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2026-09-01',
      dateTo: '2026-09-30',
    }).expect(200);

    expect(septemberPreview.body.documentCount).toBe(1);
    expect(
      septemberPreview.body.blockers.some(
        (blocker: { documentKind?: string }) =>
          blocker.documentKind === 'INVOICE',
      ),
    ).toBe(false);
  });

  it('EX-03: includes finalized credits and keeps fully credited invoice bookings', async () => {
    await openFinancePeriod();
    const invoice = await finalizeSalesInvoice(1, 120, '2026-10-05');
    const draftCredit = await createDraftCredit(invoice.id, '2026-10-20');
    await finalizeCredit(draftCredit.id);
    await closeFinancePeriod(prisma, tenantA.tenantId, '2026-10-31');

    const preview = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2026-10-01',
      dateTo: '2026-10-31',
    }).expect(200);

    expect(preview.body.documentCount).toBe(2);
    expect(preview.body.rowCount).toBeGreaterThanOrEqual(2);
    expect(preview.body.totals.length).toBeGreaterThan(0);
  });

  it('EX-04: blocks unsupported tax modes and keeps frozen rows after mapping edits', async () => {
    await openFinancePeriod();
    const invoice = await finalizeSalesInvoice(1, 90, '2026-11-08');
    await closeFinancePeriod(prisma, tenantA.tenantId, '2026-11-30');

    const beforeEdit = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2026-11-01',
      dateTo: '2026-11-30',
    }).expect(200);
    const rowCountBefore = beforeEdit.body.rowCount;

    await tenantPrisma.legalEntityAccountingProfile.updateMany({
      where: {
        tenant_id: tenantA.tenantId,
        legal_entity_id: deEntityId,
      },
      data: {
        mapping_rules: [
          {
            sourceCategoryKey: 'manual_line',
            sourceCategoryLabel: 'Manual invoice lines',
            taxMode: 'STANDARD',
            taxRate: '19.00',
            revenueAccount: '9999',
            taxTreatment: 'automatic',
          },
        ],
      },
    });

    const afterEdit = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2026-11-01',
      dateTo: '2026-11-30',
    }).expect(200);
    expect(afterEdit.body.rowCount).toBe(rowCountBefore);

    await openFinancePeriod();
    const marginInvoice = await finalizeSalesInvoice(1, 70, '2026-12-04');
    const storedInvoice = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: marginInvoice.id },
    });
    const marginSnapshot = storedInvoice.snapshot as {
      items: Array<{ accounting_allocation?: Record<string, unknown> }>;
    };
    await tenantPrisma.invoice.update({
      where: { id: marginInvoice.id },
      data: {
        tax_mode: 'MARGIN_SCHEME',
        snapshot: {
          ...(storedInvoice.snapshot as Record<string, unknown>),
          tax_mode: 'MARGIN_SCHEME',
          items: marginSnapshot.items.map((item) => ({
            ...item,
            accounting_allocation: {
              ...item.accounting_allocation,
              taxMode: 'MARGIN_SCHEME',
            },
          })),
        },
      },
    });
    await closeFinancePeriod(prisma, tenantA.tenantId, '2026-12-31');

    const marginPreview = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2026-12-01',
      dateTo: '2026-12-31',
    }).expect(200);

    // AUT-2876: DATEV can book it once the entity switches the margin scheme on, so it still blocks.
    expect(marginPreview.body.leftOut.documentCount).toBe(0);
    expect(marginPreview.body.blockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'ACCOUNTING_MAPPING_INCOMPLETE',
          documentId: marginInvoice.id,
        }),
      ]),
    );
    expect(marginPreview.body.canGenerate).toBe(false);
  });

  it('EX-07/EX-10: replays identical requests and rejects conflicts/overlap', async () => {
    await openFinancePeriod();
    await finalizeSalesInvoice(1, 100, '2026-03-10');
    await closeFinancePeriod(prisma, tenantA.tenantId, '2026-03-31');
    const preview = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2026-03-01',
      dateTo: '2026-03-31',
    }).expect(200);

    const idempotencyKey = `export-${randomUUID()}`;
    const generated = await generateExport({
      legalEntityId: deEntityId,
      dateFrom: '2026-03-01',
      dateTo: '2026-03-31',
      previewHash: preview.body.previewHash,
      profileVersion: preview.body.profileVersion,
      idempotencyKey,
      acknowledgeOverlap: true,
    }).expect(201);

    const replay = await generateExport({
      legalEntityId: deEntityId,
      dateFrom: '2026-03-01',
      dateTo: '2026-03-31',
      previewHash: preview.body.previewHash,
      profileVersion: preview.body.profileVersion,
      idempotencyKey,
      acknowledgeOverlap: true,
    }).expect(201);

    expect(replay.body.id).toBe(generated.body.id);

    await openFinancePeriod();
    await finalizeSalesInvoice(1, 20, '2026-03-11');
    await closeFinancePeriod(prisma, tenantA.tenantId, '2026-03-31');
    const secondPreview = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2026-03-01',
      dateTo: '2026-03-31',
    }).expect(200);
    const overlap = await generateExport({
      legalEntityId: deEntityId,
      dateFrom: '2026-03-01',
      dateTo: '2026-03-31',
      previewHash: secondPreview.body.previewHash,
      profileVersion: secondPreview.body.profileVersion,
      idempotencyKey: `other-${randomUUID()}`,
      acknowledgeOverlap: false,
    }).expect(422);
    expect(overlap.body.code).toBe('EXPORT_OVERLAP_NOT_ACKNOWLEDGED');
    expect(overlap.body.message).toBe(
      'Overlapping export runs require acknowledgement.',
    );

    const idempotencyConflict = await generateExport({
      legalEntityId: deEntityId,
      dateFrom: '2026-03-01',
      dateTo: '2026-03-31',
      previewHash: 'different-preview-hash',
      profileVersion: preview.body.profileVersion,
      idempotencyKey,
      acknowledgeOverlap: true,
    }).expect(409);
    expect(idempotencyConflict.body.code).toBe('EXPORT_IDEMPOTENCY_CONFLICT');
    expect(idempotencyConflict.body.message).toBe(
      'This idempotency key was already used with a different request body.',
    );

    const download = await downloadExport(generated.body.id);

    expect(download.headers['x-checksum-sha256']).toBe(generated.body.sha256);
    const csv = decodeDatevCsv(download.body as Buffer);
    expect(csv.split('\r\n')[1].split(';')).toHaveLength(
      DATEV_BUCHUNGSSTAPEL_COLUMN_COUNT,
    );
    expect(
      createHash('sha256')
        .update(download.body as Buffer)
        .digest('hex'),
    ).toBe(generated.body.sha256);

    // AUT-1289: the ACCOUNTING role runs the same routes, limited by site scope.
    const accountingToken = await seedAccountingMemberToken();
    const period = await request(app.getHttpServer())
      .get(`/api/finance/accounting-exports/${generated.body.id}`)
      .set('Authorization', `Bearer ${authTokenA}`)
      .expect(200);
    // Something new, or the run would be empty (AUT-4672).
    await openFinancePeriod();
    await finalizeSalesInvoice(1, 15, '2026-03-12');
    await closeFinancePeriod(prisma, tenantA.tenantId, '2026-03-31');
    const accountingPreview = await previewExport(
      {
        legalEntityId: deEntityId,
        dateFrom: '2026-03-01',
        dateTo: '2026-03-31',
      },
      accountingToken,
    ).expect(200);
    const accountingRun = await generateExport(
      {
        legalEntityId: period.body.legalEntityId,
        dateFrom: period.body.dateFrom,
        dateTo: period.body.dateTo,
        previewHash: accountingPreview.body.previewHash,
        profileVersion: accountingPreview.body.profileVersion,
        idempotencyKey: `accounting-${randomUUID()}`,
        acknowledgeOverlap: true,
      },
      accountingToken,
    ).expect(201);
    const accountingList = await request(app.getHttpServer())
      .get('/api/finance/accounting-exports')
      .set('Authorization', `Bearer ${accountingToken}`)
      .expect(200);
    expect(JSON.stringify(accountingList.body)).toContain(
      accountingRun.body.id,
    );
    await request(app.getHttpServer())
      .get(`/api/finance/accounting-exports/${accountingRun.body.id}`)
      .set('Authorization', `Bearer ${accountingToken}`)
      .expect(200);
    const accountingDownload = await downloadExport(
      accountingRun.body.id,
      accountingToken,
    );
    expect(accountingDownload.headers['x-checksum-sha256']).toBe(
      accountingRun.body.sha256,
    );
  });

  it('EX-08: rejects empty periods and disabled profiles', async () => {
    await openFinancePeriod();
    await closeFinancePeriod(prisma, tenantA.tenantId, '2026-04-30');

    const emptyPreview = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2026-04-01',
      dateTo: '2026-04-30',
    }).expect(200);

    expect(emptyPreview.body.documentCount).toBe(0);
    expect(emptyPreview.body.canGenerate).toBe(false);

    const emptyGenerate = await generateExport({
      legalEntityId: deEntityId,
      dateFrom: '2026-04-01',
      dateTo: '2026-04-30',
      previewHash: emptyPreview.body.previewHash,
      profileVersion: emptyPreview.body.profileVersion,
      idempotencyKey: `empty-${randomUUID()}`,
    }).expect(422);
    expect(emptyGenerate.body.code).toBe('EXPORT_EMPTY_PERIOD');

    await tenantPrisma.legalEntityAccountingProfile.updateMany({
      where: {
        tenant_id: tenantA.tenantId,
        legal_entity_id: deEntityId,
      },
      data: { is_enabled: false },
    });

    const disabledGenerate = await generateExport({
      legalEntityId: deEntityId,
      dateFrom: '2026-04-01',
      dateTo: '2026-04-30',
      previewHash: emptyPreview.body.previewHash,
      profileVersion: emptyPreview.body.profileVersion,
      idempotencyKey: `disabled-${randomUUID()}`,
    }).expect(422);
    expect(disabledGenerate.body.code).toBe('EXPORT_PROFILE_DISABLED');
    expect(disabledGenerate.body.message).toBe(
      'Accounting export profile is not enabled.',
    );

    const disabledPreview = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2026-03-01',
      dateTo: '2026-03-31',
    }).expect(200);

    expect(disabledPreview.body.canGenerate).toBe(false);

    await tenantPrisma.legalEntityAccountingProfile.updateMany({
      where: {
        tenant_id: tenantA.tenantId,
        legal_entity_id: deEntityId,
      },
      data: { is_enabled: true },
    });
  });

  it('EX-04/EX-09: leaves out cancelled invoices (AUT-2876) and blocks tenant missing-ownership without leaking IDs', async () => {
    await openFinancePeriod();
    const invoice = await finalizeSalesInvoice(1, 50, '2026-05-10');
    await closeFinancePeriod(prisma, tenantA.tenantId, '2026-05-31');

    await tenantPrisma.invoice.updateMany({
      where: { id: invoice.id },
      data: { status: 'CANCELLED' },
    });

    const cancelledPreview = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2026-05-01',
      dateTo: '2026-05-31',
    }).expect(200);

    // AUT-2876: a cancelled invoice is left out and reported, it does not block the run.
    expect(cancelledPreview.body.blockers).toEqual([]);
    expect(cancelledPreview.body.leftOut).toMatchObject({
      documentCount: 1,
      documents: [{ id: invoice.id, code: 'CANCELLED_DOCUMENT' }],
    });

    await openFinancePeriod();
    const orphanInvoice = await finalizeSalesInvoice(
      1,
      65,
      '2026-06-12',
      deSiteId,
    );
    await tenantPrisma.invoice.updateMany({
      where: { id: orphanInvoice.id },
      data: { legal_entity_id: null, site_id: deSite2Id },
    });
    await closeFinancePeriod(prisma, tenantA.tenantId, '2026-06-30');

    const ownershipPreview = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2026-06-01',
      dateTo: '2026-06-30',
    }).expect(200);

    expect(
      ownershipPreview.body.blockers.some(
        (blocker: { code: string; documentId?: string }) =>
          blocker.code === 'MISSING_OWNERSHIP_EVIDENCE' && !blocker.documentId,
      ),
    ).toBe(true);
    expect(ownershipPreview.body.canGenerate).toBe(false);
  });

  it('EX-11: re-download returns identical export bytes', async () => {
    await openFinancePeriod();
    await finalizeSalesInvoice(1, 88, '2028-03-18');
    await closeFinancePeriod(prisma, tenantA.tenantId, '2028-03-31');

    const preview = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2028-03-01',
      dateTo: '2028-03-31',
    }).expect(200);

    const generated = await generateExport({
      legalEntityId: deEntityId,
      dateFrom: '2028-03-01',
      dateTo: '2028-03-31',
      previewHash: preview.body.previewHash,
      profileVersion: preview.body.profileVersion,
      idempotencyKey: `redownload-${randomUUID()}`,
      acknowledgeOverlap: true,
    }).expect(201);

    const downloadOnce = await downloadExport(generated.body.id);

    const downloadTwice = await downloadExport(generated.body.id);

    expect(downloadOnce.body).toEqual(downloadTwice.body);
    expect(
      createHash('sha256')
        .update(downloadOnce.body as Buffer)
        .digest('hex'),
    ).toBe(generated.body.sha256);
  });

  it('AUT-2904: books equal lines of an invoice and its credit note as one row each, and per line when the profile asks', async () => {
    // A month of its own, long closed, so no other document of this suite falls into it.
    const month = new Date();
    month.setUTCDate(1);
    month.setUTCMonth(month.getUTCMonth() - 20);
    const prefix = month.toISOString().slice(0, 7);
    const day = `${prefix}-10`;
    const lastDay = `${prefix}-28`;
    await openFinancePeriod();
    const invoice = await finalizeSalesInvoice(1, 100, day, deSiteId, 3);
    const credit = await createDraftCredit(invoice.id, day);
    await finalizeCredit(credit.id);
    await closeFinancePeriod(prisma, tenantA.tenantId, lastDay);

    const exportMonth = async () => {
      const range = {
        legalEntityId: deEntityId,
        dateFrom: `${prefix}-01`,
        dateTo: lastDay,
      };
      const preview = await previewExport(range).expect(200);
      const run = await generateExport({
        ...range,
        previewHash: preview.body.previewHash,
        profileVersion: preview.body.profileVersion,
        idempotencyKey: `aut2904-${randomUUID()}`,
        acknowledgeOverlap: true,
      }).expect(201);
      const csv = decodeDatevCsv(
        (await downloadExport(run.body.id)).body as Buffer,
      );
      const amounts = csv
        .trimEnd()
        .split('\r\n')
        .slice(2)
        .map((line) => line.split(';').slice(0, 2).join(' '));
      const detail = await request(app.getHttpServer())
        .get(`/api/finance/accounting-exports/${run.body.id}`)
        .set('Authorization', `Bearer ${authTokenA}`)
        .expect(200);
      const lineCounts = (
        detail.body.documentManifest as { lineIds: string[] }[]
      ).map((document) => document.lineIds.length);
      return { preview: preview.body, amounts, lineCounts };
    };

    const grouped = await exportMonth();
    expect(grouped.amounts.sort()).toEqual(['357,00 "H"', '357,00 "S"']);
    expect(grouped.preview.rowCount).toBe(2);
    expect(grouped.lineCounts).toEqual([3, 3]);
    await takeBackRuns(prefix);

    await request(app.getHttpServer())
      .patch(`/api/legal-entities/${deEntityId}/accounting-profile`)
      .set('Authorization', `Bearer ${authTokenA}`)
      .send({
        expectedVersion: grouped.preview.profileVersion,
        serializerParams: { bookingRowsPerLine: true },
      })
      .expect(200);

    const perLine = await exportMonth();
    expect(perLine.amounts).toHaveLength(6);
    expect(perLine.preview.rowCount).toBe(6);
    expect(perLine.preview.totals).toEqual(grouped.preview.totals);
  });

  it('EX-12: lists and downloads legacy runs with null profileCode snapshots', async () => {
    await openFinancePeriod();
    await finalizeSalesInvoice(1, 55, '2028-04-12');
    await closeFinancePeriod(prisma, tenantA.tenantId, '2028-04-30');

    const preview = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2028-04-01',
      dateTo: '2028-04-30',
    }).expect(200);

    const generated = await generateExport({
      legalEntityId: deEntityId,
      dateFrom: '2028-04-01',
      dateTo: '2028-04-30',
      previewHash: preview.body.previewHash,
      profileVersion: preview.body.profileVersion,
      idempotencyKey: `legacy-snapshot-${randomUUID()}`,
      acknowledgeOverlap: true,
    }).expect(201);

    const exportRun = await tenantPrisma.accountingExport.findFirstOrThrow({
      where: { id: generated.body.id },
    });
    const legacySnapshot = {
      ...(exportRun.profile_snapshot as Record<string, unknown>),
      profileCode: null,
    };
    await tenantPrisma.accountingExport.update({
      where: { id: exportRun.id },
      data: { profile_snapshot: legacySnapshot },
    });

    const list = await request(app.getHttpServer())
      .get('/api/finance/accounting-exports')
      .query({ legalEntityId: deEntityId })
      .set('Authorization', `Bearer ${authTokenA}`)
      .expect(200);

    expect(
      list.body.data.some(
        (row: { id: string }) => row.id === generated.body.id,
      ),
    ).toBe(true);

    const download = await downloadExport(generated.body.id);

    expect(download.headers['content-disposition']).toContain('.csv');
    expect(
      createHash('sha256')
        .update(download.body as Buffer)
        .digest('hex'),
    ).toBe(generated.body.sha256);
  });

  it('EX-09b: rejects stale preview hash on generation', async () => {
    await openFinancePeriod();
    await finalizeSalesInvoice(1, 75, '2027-01-12');
    await closeFinancePeriod(prisma, tenantA.tenantId, '2027-01-31');

    const preview = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2027-01-01',
      dateTo: '2027-01-31',
    }).expect(200);

    const stale = await generateExport({
      legalEntityId: deEntityId,
      dateFrom: '2027-01-01',
      dateTo: '2027-01-31',
      previewHash: 'stale-preview-hash-value',
      profileVersion: preview.body.profileVersion,
      idempotencyKey: `stale-${randomUUID()}`,
    }).expect(409);
    expect(stale.body.code).toBe('EXPORT_PREVIEW_STALE');
    expect(stale.body.message).toBe(
      'Preview hash is stale. Run preview again before generating.',
    );
  });

  it('AUT-4672: a second run of the same period finds nothing already delivered', async () => {
    await openFinancePeriod();
    const location = await tenantPrisma.storageLocation.findFirstOrThrow({
      where: { site_id: deSiteId },
      select: { id: true },
    });

    // Period 2027-02: invoice + plus (2 * 1.2345 = 2.47) + minus (-1 * 10 = -10.00) + unvalued (null cost_basis)
    await finalizeSalesInvoice(1, 100, '2027-02-10', deSiteId);

    const plusTx = await tenantPrisma.inventoryTransaction.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: deSiteId,
        item_id: catalogItemId,
        location_id: location.id,
        quantity: '2.000',
        type: 'ADJUSTMENT',
        cost_basis: '1.2345',
        reason: 'INVENTORY_COUNT',
        createdAt: new Date('2027-02-12T10:00:00.000Z'),
      },
    });

    const minusTx = await tenantPrisma.inventoryTransaction.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: deSiteId,
        item_id: catalogItemId,
        location_id: location.id,
        quantity: '-1.000',
        type: 'ADJUSTMENT',
        cost_basis: '10.0000',
        reason: 'BREAKAGE',
        createdAt: new Date('2027-02-13T10:00:00.000Z'),
      },
    });

    const unvaluedTx = await tenantPrisma.inventoryTransaction.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: deSiteId,
        item_id: catalogItemId,
        location_id: location.id,
        quantity: '5.000',
        type: 'ADJUSTMENT',
        cost_basis: null,
        reason: 'OTHER',
        note: 'Legacy unvalued',
        createdAt: new Date('2027-02-14T10:00:00.000Z'),
      },
    });

    await closeFinancePeriod(prisma, tenantA.tenantId, '2027-02-28');

    const preview1 = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2027-02-01',
      dateTo: '2027-02-28',
    }).expect(200);

    // 1 invoice + 2 valued adjustments (unvalued omitted)
    expect(preview1.body.documentCount).toBe(3);
    expect(preview1.body.canGenerate).toBe(true);

    const gen1 = await generateExport({
      legalEntityId: deEntityId,
      dateFrom: '2027-02-01',
      dateTo: '2027-02-28',
      previewHash: preview1.body.previewHash,
      profileVersion: preview1.body.profileVersion,
      idempotencyKey: `aut1049-1-${randomUUID()}`,
      acknowledgeOverlap: true,
    }).expect(201);

    const dl1 = await downloadExport(gen1.body.id);
    const csv1 = decodeDatevCsv(dl1.body as Buffer);
    const lines1 = csv1.trimEnd().split('\r\n').slice(2);
    expect(lines1).toHaveLength(3);

    // Plus adjustment: 2,47, S, empty BU-Schlüssel
    const plusLine = lines1.find((l) => l.includes(bvNumber(plusTx)));
    expect(plusLine).toBeDefined();
    expect(plusLine!.split(';')[0]).toBe('2,47');
    expect(plusLine!.split(';')[1]).toBe('"S"');
    expect(plusLine!.split(';')[8]).toBe('');

    // Minus adjustment: 10,00, H, empty BU-Schlüssel
    const minusLine = lines1.find((l) => l.includes(bvNumber(minusTx)));
    expect(minusLine).toBeDefined();
    expect(minusLine!.split(';')[0]).toBe('10,00');
    expect(minusLine!.split(';')[1]).toBe('"H"');
    expect(minusLine!.split(';')[8]).toBe('');

    const invoiceLine1 = lines1.find(
      (l) => !l.includes(bvNumber(plusTx)) && !l.includes(bvNumber(minusTx)),
    );
    expect(invoiceLine1).toBeDefined();

    // Unvalued adjustment must never appear
    expect(csv1).not.toContain(bvNumber(unvaluedTx));

    const preview2 = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2027-02-01',
      dateTo: '2027-02-28',
    }).expect(200);
    expect(preview2.body.documentCount).toBe(0);
    expect(preview2.body.rowCount).toBe(0);
    expect(preview2.body.canGenerate).toBe(false);

    const gen2 = await generateExport({
      legalEntityId: deEntityId,
      dateFrom: '2027-02-01',
      dateTo: '2027-02-28',
      previewHash: preview2.body.previewHash,
      profileVersion: preview2.body.profileVersion,
      idempotencyKey: `aut1049-2-${randomUUID()}`,
      acknowledgeOverlap: true,
    }).expect(422);
    expect(gen2.body.code).toBe('EXPORT_EMPTY_PERIOD');
  });

  it('AUT-2893: ACCOUNTING sees creator name, file name, profile, documents and sum; other tenants see nothing', async () => {
    // Years ahead of the clock, so no other scenario's period holds documents here.
    const month = `${new Date().getUTCFullYear() + 10}-10`;
    await openFinancePeriod();
    const invoice = await finalizeSalesInvoice(1, 100, `${month}-10`);
    await closeFinancePeriod(prisma, tenantA.tenantId, `${month}-31`);
    const period = {
      legalEntityId: deEntityId,
      dateFrom: `${month}-01`,
      dateTo: `${month}-31`,
    };
    const preview = await previewExport(period).expect(200);
    const generated = await generateExport({
      ...period,
      previewHash: preview.body.previewHash,
      profileVersion: preview.body.profileVersion,
      idempotencyKey: `aut2893-${randomUUID()}`,
      acknowledgeOverlap: true,
    }).expect(201);
    await prisma.user.update({
      where: { id: userId },
      data: { firstName: 'Ada', lastName: 'Admin' },
    });
    const token = await seedAccountingMemberToken();
    const get = (path: string, bearer = token) =>
      request(app.getHttpServer())
        .get(`/api/finance/accounting-exports${path}`)
        .set('Authorization', `Bearer ${bearer}`);

    const list = await get('')
      .query({ search: generated.body.filename })
      .expect(200);
    expect(list.body.data).toEqual([
      expect.objectContaining({
        id: generated.body.id,
        filename: generated.body.filename,
        createdByName: 'Ada Admin',
        profileCode: 'ACP-DATEV-DE-EUR-1',
      }),
    ]);

    const detail = await get(`/${generated.body.id}`).expect(200);
    const stored = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: invoice.id },
      select: { total_gross: true },
    });
    const gross = stored.total_gross.toFixed(2);
    expect(detail.body.createdByName).toBe('Ada Admin');
    expect(detail.body.documents).toEqual([
      expect.objectContaining({ id: invoice.id, grossTotal: gross }),
    ]);
    expect(detail.body.grossTotal).toBe(gross);

    await get(`/${generated.body.id}`, authTokenB).expect(404);
    const foreign = await get('', authTokenB).expect(200);
    expect(foreign.body.data).toEqual([]);
  });

  // The month boundary depends only on the season, so the year follows the clock.
  const year = new Date().getUTCFullYear() + 1;

  it.each([
    {
      season: 'winter time',
      // 30.11. 23:30 and 01.12. 00:30 Vienna
      before: `${year}-11-30T22:30:00.000Z`,
      after: `${year}-11-30T23:30:00.000Z`,
      earlier: { dateFrom: `${year}-11-01`, dateTo: `${year}-11-30` },
      later: { dateFrom: `${year}-12-01`, dateTo: `${year}-12-31` },
      earlierDay: '3011',
      laterDay: '0112',
    },
    {
      season: 'summer time',
      // 30.06. 23:30 and 01.07. 00:30 Vienna
      before: `${year}-06-30T21:30:00.000Z`,
      after: `${year}-06-30T22:30:00.000Z`,
      earlier: { dateFrom: `${year}-06-01`, dateTo: `${year}-06-30` },
      later: { dateFrom: `${year}-07-01`, dateTo: `${year}-07-31` },
      earlierDay: '3006',
      laterDay: '0107',
    },
  ])(
    'AUT-2895: stock adjustments around midnight export in their Vienna month ($season)',
    async ({ before, after, earlier, later, earlierDay, laterDay }) => {
      await openFinancePeriod();
      const beforeTx = await bookValuedAdjustment({
        quantity: '1.000',
        costBasis: '5.0000',
        createdAt: before,
      });
      const afterTx = await bookValuedAdjustment({
        quantity: '2.000',
        costBasis: '5.0000',
        createdAt: after,
      });
      await closeFinancePeriod(prisma, tenantA.tenantId, later.dateTo);

      for (const [period, included, excluded, day] of [
        [earlier, beforeTx, afterTx, earlierDay],
        [later, afterTx, beforeTx, laterDay],
      ] as const) {
        const preview = await previewExport({
          legalEntityId: deEntityId,
          ...period,
        }).expect(200);
        const generated = await generateExport({
          legalEntityId: deEntityId,
          ...period,
          previewHash: preview.body.previewHash,
          profileVersion: preview.body.profileVersion,
          idempotencyKey: `aut2895-${randomUUID()}`,
          acknowledgeOverlap: true,
        }).expect(201);
        const csv = decodeDatevCsv(
          (await downloadExport(generated.body.id)).body as Buffer,
        );
        const line = csv
          .split('\r\n')
          .find((entry) => entry.includes(bvNumber(included)));

        expect(line?.split(';')[9]).toBe(day);
        expect(csv).not.toContain(bvNumber(excluded));
      }
    },
  );

  it('AUT-1082: the DATEV file is byte-identical before and after a dunning approval', async () => {
    const { invoiceDay, dateFrom, dateTo } = closedPastMonth();
    await openFinancePeriod();
    const invoice = await finalizeSalesInvoice(1, 100, invoiceDay, deSiteId);
    await makeInvoiceDunnable(tenantPrisma, {
      tenantId: tenantA.tenantId,
      invoiceId: invoice.id,
      invoiceDay,
    });
    await closeFinancePeriod(prisma, tenantA.tenantId, dateTo);

    const exportFile = async () => {
      const preview = await previewExport({
        legalEntityId: deEntityId,
        dateFrom,
        dateTo,
      }).expect(200);
      const run = await generateExport({
        legalEntityId: deEntityId,
        dateFrom,
        dateTo,
        previewHash: preview.body.previewHash,
        profileVersion: preview.body.profileVersion,
        idempotencyKey: `dun-${randomUUID()}`,
        acknowledgeOverlap: true,
      }).expect(201);
      const file = (await downloadExport(run.body.id)).body as Buffer;
      // Only the header's creation timestamp differs between two runs.
      return file.toString('latin1').replace(/;\d{14,17};/, ';<created>;');
    };

    const before = await exportFile();
    await takeBackRuns(dateFrom.slice(0, 7));
    await approveDunningNotice(app, {
      authToken: authTokenA,
      legalEntityId: deEntityId,
      invoiceId: invoice.id,
    });
    expect(await exportFile()).toBe(before);
  });

  it('AUT-1102 scenario 1: an overlapping preview writes no delivered row and lists the prior run', async () => {
    await openFinancePeriod();
    await finalizeSalesInvoice(1, 100, '2027-05-10');
    await bookValuedAdjustment({
      quantity: '2.000',
      costBasis: '1.2345',
      createdAt: '2027-05-12T10:00:00.000Z',
    });
    await closeFinancePeriod(prisma, tenantA.tenantId, '2027-05-31');

    const preview1 = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2027-05-01',
      dateTo: '2027-05-31',
    }).expect(200);
    expect(preview1.body.documentCount).toBe(2);
    expect(preview1.body.rowCount).toBe(2);

    const generated = await generateExport({
      legalEntityId: deEntityId,
      dateFrom: '2027-05-01',
      dateTo: '2027-05-31',
      previewHash: preview1.body.previewHash,
      profileVersion: preview1.body.profileVersion,
      idempotencyKey: `aut1102-s1-${randomUUID()}`,
      acknowledgeOverlap: true,
    }).expect(201);

    const preview2 = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2027-05-01',
      dateTo: '2027-05-31',
    }).expect(200);

    expect(preview2.body.documentCount).toBe(0);
    expect(preview2.body.rowCount).toBe(0);
    expect(preview2.body.overlaps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: generated.body.id }),
      ]),
    );
  });

  it('AUT-1102 scenario 2: generate without acknowledgeOverlap returns 422 and writes no run', async () => {
    await openFinancePeriod();
    await finalizeSalesInvoice(1, 80, '2027-06-10');
    await bookValuedAdjustment({
      quantity: '1.000',
      costBasis: '5.0000',
      createdAt: '2027-06-11T10:00:00.000Z',
    });
    await closeFinancePeriod(prisma, tenantA.tenantId, '2027-06-30');

    const preview = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2027-06-01',
      dateTo: '2027-06-30',
    }).expect(200);

    await generateExport({
      legalEntityId: deEntityId,
      dateFrom: '2027-06-01',
      dateTo: '2027-06-30',
      previewHash: preview.body.previewHash,
      profileVersion: preview.body.profileVersion,
      idempotencyKey: `aut1102-s2-${randomUUID()}`,
      acknowledgeOverlap: true,
    }).expect(201);

    await bookValuedAdjustment({
      quantity: '1.000',
      costBasis: '2.0000',
      createdAt: '2027-06-12T10:00:00.000Z',
    });
    const overlapPreview = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2027-06-01',
      dateTo: '2027-06-30',
    }).expect(200);
    const runsBefore = await tenantPrisma.accountingExport.count({
      where: { tenant_id: tenantA.tenantId, legal_entity_id: deEntityId },
    });

    const rejected = await generateExport({
      legalEntityId: deEntityId,
      dateFrom: '2027-06-01',
      dateTo: '2027-06-30',
      previewHash: overlapPreview.body.previewHash,
      profileVersion: overlapPreview.body.profileVersion,
      idempotencyKey: `aut1102-s2-deny-${randomUUID()}`,
      acknowledgeOverlap: false,
    }).expect(422);

    expect(rejected.body.code).toBe('EXPORT_OVERLAP_NOT_ACKNOWLEDGED');
    expect(
      await tenantPrisma.accountingExport.count({
        where: { tenant_id: tenantA.tenantId, legal_entity_id: deEntityId },
      }),
    ).toBe(runsBefore);
  });

  it('AUT-4672: an acknowledged second run holds only the later adjustment', async () => {
    await openFinancePeriod();
    await finalizeSalesInvoice(1, 40, '2027-08-10');
    const original = await bookValuedAdjustment({
      quantity: '2.000',
      costBasis: '1.2345',
      createdAt: '2027-08-12T10:00:00.000Z',
    });
    await closeFinancePeriod(prisma, tenantA.tenantId, '2027-08-31');

    const preview1 = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2027-08-01',
      dateTo: '2027-08-31',
    }).expect(200);
    const gen1 = await generateExport({
      legalEntityId: deEntityId,
      dateFrom: '2027-08-01',
      dateTo: '2027-08-31',
      previewHash: preview1.body.previewHash,
      profileVersion: preview1.body.profileVersion,
      idempotencyKey: `aut1102-s4-a-${randomUUID()}`,
      acknowledgeOverlap: true,
    }).expect(201);
    const added = await bookValuedAdjustment({
      quantity: '4.000',
      costBasis: '2.5000',
      createdAt: '2027-08-20T10:00:00.000Z',
      reason: 'BREAKAGE',
    });

    const preview2 = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2027-08-01',
      dateTo: '2027-08-31',
    }).expect(200);
    expect(preview2.body.documentCount).toBe(1);

    const gen2 = await generateExport({
      legalEntityId: deEntityId,
      dateFrom: '2027-08-01',
      dateTo: '2027-08-31',
      previewHash: preview2.body.previewHash,
      profileVersion: preview2.body.profileVersion,
      idempotencyKey: `aut1102-s4-b-${randomUUID()}`,
      acknowledgeOverlap: true,
    }).expect(201);
    expect(gen2.body.id).not.toBe(gen1.body.id);

    const csv2 = decodeDatevCsv(
      (await downloadExport(gen2.body.id)).body as Buffer,
    );
    const lines2 = csv2.trimEnd().split('\r\n').slice(2);
    expect(lines2).toHaveLength(1);
    expect(lines2[0]).toContain(bvNumber(added));
    expect(lines2[0].split(';')[0]).toBe('10,00');
    expect(lines2[0].split(';')[8]).toBe('');
    expect(csv2).not.toContain(bvNumber(original));
  });

  it('returns EXPORT_PERIOD_NOT_CLOSED when the preview ends after the lock date', async () => {
    await closeFinancePeriod(prisma, tenantA.tenantId, '2026-11-01');

    const response = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2026-11-01',
      dateTo: '2026-11-15',
    }).expect(422);

    expect(response.body.code).toBe('EXPORT_PERIOD_NOT_CLOSED');
    expect(response.body.message).toBe('Export period is not closed.');
  });

  it('returns EXPORT_RANGE_CROSSES_FISCAL_YEAR when the preview spans two fiscal years', async () => {
    const response = await previewExport({
      legalEntityId: deEntityId,
      dateFrom: '2026-12-01',
      dateTo: '2027-01-15',
    }).expect(422);

    expect(response.body.code).toBe('EXPORT_RANGE_CROSSES_FISCAL_YEAR');
    expect(response.body.message).toBe(
      'Export range must stay within one fiscal year.',
    );
    expect(response.body.fiscalYearStartMonth).toBe('1');
  });

  /** Posts one bill with a return line in August and returns the exported DATEV rows. */
  async function exportPostedBill(billNumber: string): Promise<string[][]> {
    await seedDeAccountingExportProfile(prisma, tenantA.tenantId, deEntityId, {
      isEnabled: true,
      serializerParams: {
        ...STOCK_ACCOUNT_PARAMS,
        purchaseExpenseAccount: '3400',
      },
    });
    const augustDay = (day: number) =>
      new Date(Date.UTC(2026, 7, day)).toISOString().slice(0, 10);
    const vendor = await tenantPrisma.vendor.create({
      data: {
        tenant_id: tenantA.tenantId,
        name: 'Rueckgabe Lieferant',
        email: `aut2879-${randomUUID()}@example.com`,
        account_number: `7${Date.now().toString().slice(-8)}`,
      },
    });
    const order = await tenantPrisma.purchaseOrder.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: deSiteId,
        vendor_id: vendor.id,
        order_number: `PO-2879-${randomUUID().slice(0, 8)}`,
        items: {
          create: {
            tenant_id: tenantA.tenantId,
            catalog_item_id: catalogItemId,
            quantity: 2,
          },
        },
      },
      select: { items: { select: { id: true } } },
    });
    const orderItemId = order.items[0].id;
    const bill = await tenantPrisma.purchaseInvoice.create({
      data: {
        tenant_id: tenantA.tenantId,
        vendor_id: vendor.id,
        vendor_invoice_number: billNumber,
        status: 'POSTED',
        invoice_date: new Date(Date.UTC(2026, 7, 10)),
        due_date: new Date(Date.UTC(2026, 8, 10)),
        total_amount: 205.9,
      },
    });
    await tenantPrisma.purchaseInvoiceLine.createMany({
      data: [
        {
          description: 'Teil',
          quantity: 2,
          unit_price: 100,
          tax_rate: 19,
          line_total: 238,
        },
        {
          description: 'Rueckgabe',
          quantity: -1,
          unit_price: 30,
          tax_rate: 7,
          line_total: -32.1,
        },
      ].map((line) => ({
        ...line,
        tenant_id: tenantA.tenantId,
        purchase_invoice_id: bill.id,
        purchase_order_item_id: orderItemId,
      })),
    });
    await openFinancePeriod();
    await closeFinancePeriod(prisma, tenantA.tenantId, augustDay(31));

    const range = {
      legalEntityId: deEntityId,
      dateFrom: augustDay(1),
      dateTo: augustDay(31),
    };
    const preview = await previewExport(range).expect(200);
    expect(preview.body.blockers).toEqual([]);
    expect(preview.body.canGenerate).toBe(true);

    const generated = await generateExport({
      ...range,
      previewHash: preview.body.previewHash,
      profileVersion: preview.body.profileVersion,
      idempotencyKey: `export-${randomUUID()}`,
      acknowledgeOverlap: true,
    }).expect(201);

    const download = await downloadExport(generated.body.id);
    return decodeDatevCsv(download.body as Buffer)
      .trimEnd()
      .split('\r\n')
      .slice(2)
      .map((line) => line.split(';'));
  }

  it('AUT-2879: creates the export for a bill with a return line instead of failing with 500', async () => {
    const billNumber = `ER-2879-${randomUUID().slice(0, 8)}`;
    const lines = (await exportPostedBill(billNumber)).filter((fields) =>
      fields.includes(`"${billNumber}"`),
    );
    expect(lines.map((fields) => [fields[1], fields[0]])).toEqual([
      ['"S"', '32,10'],
      ['"H"', '238,00'],
    ]);
  });

  it('AUT-2888: names documents changed since a run and marks each exported document', async () => {
    // A March years ahead of the clock: no other case in this file books there.
    const march = `${new Date().getUTCFullYear() + 5}-03`;
    const monthEnd = `${march}-31`;
    await openFinancePeriod();
    const kept = await finalizeSalesInvoice(1, 10, `${march}-05`);
    const cancelled = await finalizeSalesInvoice(1, 20, `${march}-06`);
    const edited = await finalizeSalesInvoice(1, 30, `${march}-07`);
    await closeFinancePeriod(prisma, tenantA.tenantId, monthEnd);

    const period = {
      legalEntityId: deEntityId,
      dateFrom: `${march}-01`,
      dateTo: monthEnd,
    };
    const preview = await previewExport(period).expect(200);
    const run = await generateExport({
      ...period,
      previewHash: preview.body.previewHash,
      profileVersion: preview.body.profileVersion,
      idempotencyKey: `changes-${randomUUID()}`,
    }).expect(201);

    const get = (path: string, token = authTokenA) =>
      request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${token}`);
    const detailPath = `/api/finance/accounting-exports/${run.body.id}`;
    const unchanged = await get(detailPath).expect(200);
    expect(unchanged.body.changesSinceRun).toEqual({
      added: [],
      changed: [],
      cancelled: [],
    });

    await tenantPrisma.invoice.updateMany({
      where: { id: cancelled.id },
      data: { status: 'CANCELLED' },
    });
    const stored = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: edited.id },
    });
    await tenantPrisma.invoice.updateMany({
      where: { id: edited.id },
      data: {
        snapshot: {
          ...(stored.snapshot as Record<string, unknown>),
          footer_note: 'corrected',
        },
      },
    });
    await openFinancePeriod();
    const added = await finalizeSalesInvoice(1, 40, `${march}-08`);
    await closeFinancePeriod(prisma, tenantA.tenantId, monthEnd);

    const expected = {
      added: [expect.objectContaining({ id: added.id })],
      changed: [expect.objectContaining({ id: edited.id })],
      cancelled: [expect.objectContaining({ id: cancelled.id })],
    };
    const detail = await get(detailPath).expect(200);
    expect(detail.body.changesSinceRun).toEqual(expected);

    const list = await get('/api/finance/accounting-exports')
      .query({ legalEntityId: deEntityId })
      .expect(200);
    expect(
      list.body.data.find((row: { id: string }) => row.id === run.body.id)
        .changesSinceRun,
    ).toEqual(expected);

    const second = await previewExport(period).expect(200);
    expect(second.body.overlaps).toEqual([
      expect.objectContaining({
        id: run.body.id,
        changesSinceRun: expected,
      }),
    ]);

    const readiness = (query: Record<string, string> = {}) =>
      get('/api/finance/accounting-export-readiness')
        .query({ ...period, ...query })
        .expect(200);
    const rows: Array<{
      id: string;
      exportedAt: string | null;
      changedSinceExport: boolean;
    }> = (await readiness()).body.data;
    const state = new Map(
      rows.map((row) => [
        row.id,
        [row.exportedAt, row.changedSinceExport] as const,
      ]),
    );
    expect(state.get(kept.id)).toEqual([run.body.createdAt, false]);
    expect(state.get(edited.id)).toEqual([run.body.createdAt, true]);
    expect(state.get(added.id)).toEqual([null, false]);

    const open = await readiness({ exportStatus: 'NOT_EXPORTED' });
    expect(open.body.data.map((row: { id: string }) => row.id)).toEqual([
      `${cancelled.id}:reversal`,
      added.id,
    ]);
    const done = await readiness({ exportStatus: 'EXPORTED' });
    expect(done.body.meta.total).toBe(3);

    // Another tenant can neither read the run nor learn which documents changed.
    await get(detailPath, authTokenB).expect(404);
    const foreignList = await get(
      '/api/finance/accounting-exports',
      authTokenB,
    ).expect(200);
    expect(foreignList.body.data).toEqual([]);
  });

  it('AUT-2900: writes a long vendor number with umlauts shortened to Belegfeld 1 and in full to the booking text', async () => {
    const billNumber = 'DE-Größe/2026-0000012345678901234567890';
    const lines = (await exportPostedBill(billNumber)).filter((fields) =>
      fields.includes(`"ER ${billNumber}"`),
    );
    expect(lines).toHaveLength(2);
    for (const fields of lines) {
      expect(fields[10]).toMatch(
        /^"DE-Groesse\/2026-00000123456-[0-9A-F]{8}"$/,
      );
    }
  });
});
