import type { INestApplication } from '@nestjs/common';
import { Prisma, TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { ensureLegalEntityFinanceSettings } from '../src/finance/legal-entity-finance-settings.helpers.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  closeFinancePeriod,
  createAccountingExportInvoice,
  openAccountingExportFinancePeriod,
  seedDeAccountingExportProfile,
} from './accounting-export-test-utils.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import {
  cleanupTestUsers,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

// The whole scenario lives in the month before the run, so the period is over.
const today = new Date();
const dayOfLastMonth = (day: number) =>
  new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, day))
    .toISOString()
    .slice(0, 10);
const INVOICE_DATE = dayOfLastMonth(5);
// Day 0 of a month is the last day of the month before it.
const PERIOD = {
  dateFrom: dayOfLastMonth(1),
  dateTo: new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0))
    .toISOString()
    .slice(0, 10),
};

/** AUT-2899: an issued invoice without a frozen account becomes exportable. */
describe('Accounting allocation backfill (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantPrisma: PrismaService;
  let tenant: TestTenantResult;
  let owner: string;
  let entityId: string;
  let siteId: string;
  let invoiceId: string;
  let itemId: string;

  const path = (id = invoiceId) =>
    `/api/finance/accounting-export-readiness/invoices/${id}/missing-allocations`;
  const get = (url: string, auth = owner) =>
    request(app.getHttpServer()).get(url).set('Authorization', auth);
  const post = (body: object, auth = owner, url = path()) =>
    request(app.getHttpServer())
      .post(url)
      .set('Authorization', auth)
      .send(body);
  const readiness = () =>
    get(
      `/api/finance/accounting-export-readiness?legalEntityId=${entityId}&dateFrom=${PERIOD.dateFrom}&dateTo=${PERIOD.dateTo}`,
    ).expect(200);
  const account = (revenueAccount: string, id = itemId) => ({
    lines: [{ itemId: id, revenueAccount }],
  });
  const storedInvoice = async () =>
    await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
      include: { items: true },
    });

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const authService = app.get(AuthService);
    tenant = await createTestTenant(prisma, 'aut2899');
    tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    owner = `Bearer ${createTestAuthToken(authService, tenant)}`;

    // Invoice numbers are unique across tenants in this database.
    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE "accounting_exports", "credit_note_items", "credit_notes",
        "credit_note_sequences", "invoice_items", "invoices", "invoice_sequences",
        "sales_order_items", "sales_orders" CASCADE;
    `);

    const entity = await tenantPrisma.legalEntity.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Nachtrag GmbH',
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
    entityId = entity.id;
    const site = await tenantPrisma.site.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: entityId,
        code: 'DE-NT',
        name: 'Nachtrag',
        timezone: 'Europe/Berlin',
        holiday_country_iso: 'DE',
        is_active: true,
      },
    });
    siteId = site.id;
    const user = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
    });
    await tenantPrisma.siteMembership.create({
      data: {
        tenant_id: tenant.tenantId,
        user_id: user.id,
        site_id: siteId,
        is_active: true,
      },
    });
    await prisma.user.update({
      where: { id: user.id },
      data: { active_site_id: siteId },
    });
    await seedDeAccountingExportProfile(prisma, tenant.tenantId, entityId, {
      isEnabled: true,
    });
    await seedReadySellerAndAccountingProfile(prisma, tenant.tenantId);
    const customer = await seedInvoiceReadyCustomer(prisma, tenant.tenantId);
    const catalogItem = await tenantPrisma.catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `AUT2899-${Date.now()}`,
        name: 'Brake Disc',
        cost_price: 20,
        retail_price: 40,
      },
    });
    const location = await tenantPrisma.storageLocation.create({
      data: {
        tenant_id: tenant.tenantId,
        code: 'NT-A1',
        name: 'Warehouse',
        type: 'warehouse',
        site_id: siteId,
      },
    });
    await tenantPrisma.inventoryStock.create({
      data: {
        tenant_id: tenant.tenantId,
        catalog_item_id: catalogItem.id,
        site_id: siteId,
        location_id: location.id,
        quantity_on_hand: 100,
      },
    });
    await openAccountingExportFinancePeriod(tenantPrisma, tenant.tenantId);
    await ensureLegalEntityFinanceSettings(
      tenantPrisma,
      tenant.tenantId,
      entityId,
    );
    const invoice = await createAccountingExportInvoice(
      {
        app,
        tenantPrisma,
        authToken: owner.slice('Bearer '.length),
        customerId: customer.id,
        catalogItemId: catalogItem.id,
      },
      {
        quantity: 1,
        unitPrice: 100,
        invoiceDate: INVOICE_DATE,
        siteId,
        legalEntityId: entityId,
      },
    );
    invoiceId = invoice.id;
    await closeFinancePeriod(prisma, tenant.tenantId, PERIOD.dateTo);

    // An invoice issued before the profile: no account on the line or in the snapshot.
    const stored = await storedInvoice();
    itemId = stored.items[0].id;
    const snapshot = stored.snapshot as { items: Record<string, unknown>[] };
    await tenantPrisma.invoiceItem.update({
      where: { id: itemId },
      data: { accounting_snapshot: Prisma.DbNull },
    });
    await tenantPrisma.invoice.update({
      where: { id: invoiceId },
      data: {
        snapshot: {
          ...snapshot,
          items: snapshot.items.map((line) => ({
            ...line,
            accounting_allocation: null,
          })),
        },
      },
    });
  });

  afterAll(async () => {
    await tenantPrisma.invoiceItem.deleteMany();
    await tenantPrisma.invoice.deleteMany();
    await tenantPrisma.invoiceSequence.deleteMany();
    await tenantPrisma.salesOrderItem.deleteMany();
    await tenantPrisma.salesOrder.deleteMany();
    await teardownTestApp(app, prisma);
  });

  it('WHEN a line has no account THEN readiness names the position and a suggestion is offered', async () => {
    const { body } = await readiness();
    expect(body.data[0].blockers).toEqual([
      expect.objectContaining({
        code: 'ACCOUNTING_MAPPING_INCOMPLETE',
        lines: [{ itemId, lineNumber: 1, description: 'Brake Disc' }],
      }),
    ]);

    const missing = await get(path()).expect(200);
    expect(missing.body).toEqual({
      debtorAccountConfigured: true,
      lines: [
        expect.objectContaining({ itemId, suggestedRevenueAccount: '8400' }),
      ],
    });
  });

  it('WHEN the role may not export, the site is not assigned or the tenant differs THEN nothing is written', async () => {
    const authService = app.get(AuthService);
    const tech = await createMemberBearer(
      prisma,
      authService,
      tenant,
      TenantMemberRole.TECH,
    );
    await get(path(), tech).expect(403);
    await post(account('8400'), tech).expect(403);

    // ACCOUNTING without a membership of the invoice's site.
    const accounting = await createMemberBearer(
      prisma,
      authService,
      tenant,
      TenantMemberRole.ACCOUNTING,
    );
    await post(account('8400'), accounting).expect(403);

    const other = await createTestTenant(prisma, 'aut2899b');
    const foreign = `Bearer ${createTestAuthToken(authService, other)}`;
    await get(path(), foreign).expect(404);
    await post(account('8400'), foreign).expect(404);

    const users = await prisma.user.findMany({
      where: {
        email: {
          in: [
            `tech-${tenant.tenantId}@example.com`,
            `accounting-${tenant.tenantId}@example.com`,
          ],
        },
      },
      select: { id: true },
    });
    await cleanupTestUsers(
      prisma,
      users.map((user) => user.id),
    );
    expect((await storedInvoice()).items[0].accounting_snapshot).toBeNull();
  });

  it('WHEN the account is added THEN the preview has no blocker, the invoice is unchanged and the change is logged', async () => {
    await post(account('not-a-number')).expect(400);
    const before = await storedInvoice();

    const result = await post(account('8401')).expect(200);
    expect(result.body.lines).toEqual([]);

    const after = await storedInvoice();
    expect(after.snapshot).toEqual(before.snapshot);
    expect(after.updatedAt).toEqual(before.updatedAt);
    expect(after.items[0].accounting_snapshot).toMatchObject({
      revenueAccount: '8401',
      debtorAccount: '1000',
      taxRate: '19.00',
      countryIso: 'DE',
    });
    const audit = await tenantPrisma.auditLog.findMany({
      where: {
        tenant_id: tenant.tenantId,
        entity_type: 'Invoice',
        entity_id: invoiceId,
        after: {
          path: ['event'],
          equals: 'invoice.accounting_allocation_backfilled',
        },
      },
    });
    expect(audit).toHaveLength(1);

    expect((await readiness()).body.data[0].blockers).toEqual([]);
    const preview = await request(app.getHttpServer())
      .post('/api/finance/accounting-exports/preview')
      .set('Authorization', owner)
      .send({ legalEntityId: entityId, ...PERIOD })
      .expect(200);
    expect(preview.body.blockers).toEqual([]);
  });

  it('WHEN a line already has an account THEN it is not overwritten', async () => {
    const response = await post(account('9999')).expect(409);
    expect(response.body.code).toBe('ACCOUNTING_ALLOCATION_NOT_MISSING');
    expect((await storedInvoice()).items[0].accounting_snapshot).toMatchObject({
      revenueAccount: '8401',
    });
  });
});
