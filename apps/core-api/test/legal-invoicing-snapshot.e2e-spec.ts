import { createE2eApp } from './helpers/e2e-suite.js';
import { asBinary } from './support/binary-response.js';
import { readPdfText } from './pdf-text-test-utils.js';
import {
  countDbStatements,
  runWithFailingAuditLogInserts,
} from './helpers/db-statement-counter.js';

import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SiteService } from '../src/site/site.service.js';
import { FIXED_SOURCE_CATEGORY_KEYS } from '../src/finance/accounting-profile/accounting-profile.types.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
  type TestTenantResult,
} from './tenant-test-utils.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';
import {
  calendarDateInTimeZone,
  calendarYearInTimeZone,
} from '../src/sales/helpers/invoice-number.helpers.js';

function vin(tag: string) {
  return `WVW${tag
    .replace(/[^A-Z0-9]/gi, 'X')
    .toUpperCase()
    .padEnd(14, '0')
    .slice(0, 14)}`;
}

describe('Legal invoicing snapshot v2 (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantPrisma: PrismaService;
  let authService: AuthService;
  let siteService: SiteService;
  let tenant: TestTenantResult;
  let authToken: string;
  let siteId: string;
  let customerId: string;
  let catalogItemId: string;
  let vehicleId: string;
  let vendorId: string;

  beforeAll(async () => {
    app = await createE2eApp();

    prisma = app.get<PrismaService>(PrismaService);
    authService = app.get<AuthService>(AuthService);
    siteService = app.get<SiteService>(SiteService);

    tenant = await createTestTenant(prisma, 'aut298');
    tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    authToken = createTestAuthToken(authService, tenant);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);

    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE
        "inventory_transactions",
        "inventory_stocks",
        "invoice_items",
        "invoices",
        "invoice_sequences",
        "sales_order_items",
        "sales_orders"
      CASCADE;
    `);

    await seedReadySellerAndAccountingProfile(prisma, tenant.tenantId, {
      includeVehicleMargin: true,
    });
    const customer = await seedInvoiceReadyCustomer(prisma, tenant.tenantId);
    customerId = customer.id;

    const vendor = await tenantPrisma.vendor.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Used Cars GmbH',
        email: `vendor-${Date.now()}@cars.test`,
        account_number: 'VC-001',
      },
    });
    vendorId = vendor.id;

    const vehicle = await tenantPrisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'Volkswagen',
        model: 'Golf',
        year: 2018,
        vin: vin(`AUT298-${Date.now()}`),
        customer_id: customerId,
      },
    });
    vehicleId = vehicle.id;

    const catalogItem = await tenantPrisma.catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `AUT298-${Date.now()}`,
        name: 'Brake Pad',
        cost_price: 10,
        retail_price: 20,
      },
    });
    catalogItemId = catalogItem.id;

    const location = await tenantPrisma.storageLocation.create({
      data: {
        tenant_id: tenant.tenantId,
        code: `LOC-${Date.now()}`,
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
  });

  afterAll(async () => {
    // Free globally-unique workshop order numbers for later e2e suites.
    await tenantPrisma.invoiceItem.deleteMany();
    await tenantPrisma.invoice.deleteMany();
    await tenantPrisma.invoiceSequence.deleteMany();
    await tenantPrisma.salesOrderItem.deleteMany();
    await tenantPrisma.salesOrder.deleteMany();
    await tenantPrisma.vehicleLedgerEntry.deleteMany();
    await tenantPrisma.vehicleSale.deleteMany();
    await tenantPrisma.vehiclePurchase.deleteMany();
    await tenantPrisma.workshopTaskLineItem.deleteMany();
    await tenantPrisma.workshopTask.deleteMany();
    await tenantPrisma.workshopOrder.deleteMany();
    await teardownTestApp(app, prisma);
  });

  async function createSalesOrderInvoice(
    lineCount = 1,
    quantity = 1,
    itemId = catalogItemId,
    taxRate = 20,
  ) {
    const orderRes = await request(app.getHttpServer())
      .post('/api/sales-orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customer_id: customerId,
        items: Array.from({ length: lineCount }, () => ({
          catalog_item_id: itemId,
          description: 'Brake Pad',
          quantity,
          unit_price: 100,
          tax_rate: taxRate,
        })),
      })
      .expect(201);

    await tenantPrisma.salesOrder.updateMany({
      where: { id: orderRes.body.id },
      data: { status: 'CONFIRMED' },
    });

    const invoiceRes = await request(app.getHttpServer())
      .post(`/api/sales-orders/${orderRes.body.id}/create-invoice`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);

    return invoiceRes.body;
  }

  async function createCompletedWorkshopDraftInvoice(
    lineCount = 1,
    linePrice: {
      qty: number;
      unitPrice: number;
      grossUnitPrice?: number;
    } = { qty: 2, unitPrice: 80 },
  ) {
    const orderRes = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId,
        odometer: 120000,
        fuelLevel: 40,
        notes: 'Brake noise',
      })
      .expect(201);

    const taskRes = await request(app.getHttpServer())
      .post(`/api/workshop/orders/${orderRes.body.id}/tasks`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ title: 'Replace brake pads' })
      .expect(201);

    await request(app.getHttpServer())
      .patch(
        `/api/workshop/orders/${orderRes.body.id}/tasks/${taskRes.body.id}/line-items`,
      )
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expectedLineItemsVersion: 0,
        items: Array.from({ length: lineCount }, (_, index) => ({
          type: 'LABOR',
          itemNo: `LAB-${String(index + 1).padStart(3, '0')}`,
          description: 'Brake labor',
          ...linePrice,
        })),
      })
      .expect(200);

    await request(app.getHttpServer())
      .patch(
        `/api/workshop/orders/${orderRes.body.id}/tasks/${taskRes.body.id}`,
      )
      .set('Authorization', `Bearer ${authToken}`)
      .send({ status: 'DONE' })
      .expect(200);

    const invoiceRes = await request(app.getHttpServer())
      .post('/api/invoices/drafts')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ workshopOrderId: orderRes.body.id })
      .expect(201);

    return { orderId: orderRes.body.id, invoice: invoiceRes.body };
  }

  it('AUT-1087 S3: carries gross workshop rounding through issue separately from VAT', async () => {
    const { invoice } = await createCompletedWorkshopDraftInvoice(3, {
      qty: 1,
      unitPrice: 10,
      grossUnitPrice: 10,
    });

    expect(invoice).toMatchObject({
      total_net: '24.99',
      total_tax: '5',
      total_gross: '30',
    });

    await request(app.getHttpServer())
      .patch(`/api/invoices/${invoice.id}/issue`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const issued = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: invoice.id, tenant_id: tenant.tenantId },
    });
    expect({
      gross: issued.total_gross.toFixed(2),
      snapshot: issued.snapshot,
    }).toMatchObject({
      gross: '30.00',
      snapshot: {
        vat_calculation: 'PER_RATE',
        total_net: '24.99',
        total_tax: '5.00',
        rounding_amount: '0.01',
        total_gross: '30.00',
        tax_breakdown: [
          { rate: '20.00', net: '24.99', tax: '5.00', gross: '29.99' },
        ],
      },
    });
  });

  async function createSecondSite() {
    const legalEntity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
    });
    const user = await tenantPrisma.user.findFirstOrThrow({
      where: { email: tenant.email },
    });
    const site = await runWithTenantContext(tenant.tenantId, () =>
      siteService.createSite({
        legalEntityId: legalEntity.id,
        code: 'SECOND',
        name: 'Second Site',
      }),
    );
    await runWithTenantContext(tenant.tenantId, () =>
      siteService.addSiteMembership(site.id, { userId: user.id }),
    );
    return site;
  }

  it('LI-02/LI-03: sales finalize writes v2 seller snapshot from source site', async () => {
    const draft = await createSalesOrderInvoice();

    const finalizeRes = await request(app.getHttpServer())
      .put(`/api/sales/invoices/${draft.id}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const invoice = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: finalizeRes.body.id },
      include: { items: true },
    });

    expect(invoice.site_id).toBe(siteId);
    expect(invoice.legal_entity_id).toBeTruthy();
    // AUT-1088: finalize never persists a null due_date (sales source).
    expect(invoice.due_date).not.toBeNull();
    expect(invoice.snapshot).toMatchObject({
      schema_version: 2,
      site_id: siteId,
      seller: {
        name: expect.stringContaining('GmbH'),
      },
    });
    expect(invoice.items[0].accounting_snapshot).toBeTruthy();
  });

  it('AUT-2376: an order at 0 % stays 0 % through the editor save and finalize (revenue group at 20 %), never a silent 20 %', async () => {
    const revenueGroup = await tenantPrisma.revenueGroup.create({
      data: {
        tenant_id: tenant.tenantId,
        name: `AUT2376-${Date.now()}`,
        tax_rate: 20,
        account_number: '4000',
      },
    });
    const item = await tenantPrisma.catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `AUT2376-${Date.now()}`,
        name: 'Export part',
        cost_price: 10,
        retail_price: 100,
        revenue_group_id: revenueGroup.id,
      },
    });
    const draft = await createSalesOrderInvoice(1, 1, item.id, 0);

    // The editor's autosave / finalize save sends the stored rate back.
    await request(app.getHttpServer())
      .patch(`/api/sales/invoices/${draft.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        items: [
          {
            catalogItemId: item.id,
            description: 'Export part',
            quantity: 1,
            unitPrice: 100,
            taxRate: 0,
          },
        ],
      })
      .expect(200);
    const saved = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: draft.id },
      include: { items: true },
    });
    expect(saved.items[0].tax_rate.toString()).toBe('0');
    expect(saved.total_gross.toString()).toBe('100');

    const finalizeRes = await request(app.getHttpServer())
      .put(`/api/sales/invoices/${draft.id}/finalize`)
      .set('Authorization', `Bearer ${authToken}`);
    const after = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: draft.id },
      include: { items: true },
    });
    expect(after.items[0].tax_rate.toString()).toBe('0');
    if (finalizeRes.status === 200) {
      expect(after.status).toBe('FINALIZED');
      expect(after.total_gross.toString()).toBe('100');
    } else {
      expect(finalizeRes.status).toBe(422);
      expect(finalizeRes.body.code).toBe('ACCOUNTING_MAPPING_INCOMPLETE');
      expect(finalizeRes.body).toMatchObject({
        lineNumber: '1',
        taxRate: '0.00',
      });
      expect(after.status).toBe('DRAFT');
    }
  });

  it.each([
    [
      'sales finalize',
      createSalesOrderInvoice,
      (invoiceId: string) =>
        request(app.getHttpServer()).put(
          `/api/sales/invoices/${invoiceId}/finalize`,
        ),
    ],
    [
      'workshop issue',
      async (lineCount: number) =>
        (await createCompletedWorkshopDraftInvoice(lineCount)).invoice,
      (invoiceId: string) =>
        request(app.getHttpServer()).patch(`/api/invoices/${invoiceId}/issue`),
    ],
  ])(
    'AUT-860 S1/AUT-905: %s sends the same total number of SQL statements, audit writes included, for 2 and 10 lines',
    async (_flow, createDraft, send) => {
      const statementsFor = async (lineCount: number) => {
        const draft = await createDraft(lineCount);
        return countDbStatements(async () => {
          await send(draft.id)
            .set('Authorization', `Bearer ${authToken}`)
            .expect(200);
        });
      };

      const twoLines = await statementsFor(2);
      const tenLines = await statementsFor(10);

      expect(tenLines).toBe(twoLines);
    },
  );

  it('AUT-905: a failed audit write rolls back the sales finalize', async () => {
    const draft = await createSalesOrderInvoice();

    const { failedAuditInserts } = await runWithFailingAuditLogInserts(
      async () => {
        await request(app.getHttpServer())
          .put(`/api/sales/invoices/${draft.id}/finalize`)
          .set('Authorization', `Bearer ${authToken}`)
          .expect(500);
      },
    );

    expect(failedAuditInserts).toBeGreaterThan(0);
    const invoice = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: draft.id },
    });
    expect(invoice).toMatchObject({ status: 'DRAFT', invoice_number: null });
  });

  it('AUT-860 S2: two invoices finalized at the same time get unique, gap-free numbers', async () => {
    const drafts = await Promise.all([
      createSalesOrderInvoice(),
      createSalesOrderInvoice(),
    ]);

    const responses = await Promise.all(
      drafts.map((draft) =>
        request(app.getHttpServer())
          .put(`/api/sales/invoices/${draft.id}/finalize`)
          .set('Authorization', `Bearer ${authToken}`),
      ),
    );

    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    const sequences = responses
      .map((response) => Number(response.body.invoice_number.split('-')[2]))
      .sort((left, right) => left - right);
    expect(sequences[1]).toBe(sequences[0] + 1);
    const sequenceRow = await tenantPrisma.invoiceSequence.findFirstOrThrow({
      where: { year: calendarYearInTimeZone(new Date()) },
    });
    expect(sequenceRow.current).toBe(sequences[1]);
  });

  it('AUT-860 S4: a finalize that fails after the number is allocated leaves no trace', async () => {
    const scarceItem = await tenantPrisma.catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `AUT860-${Date.now()}`,
        name: 'Scarce Part',
        cost_price: 10,
        retail_price: 20,
      },
    });
    const location = await tenantPrisma.storageLocation.findFirstOrThrow({
      where: { site_id: siteId },
    });
    await tenantPrisma.inventoryStock.create({
      data: {
        tenant_id: tenant.tenantId,
        catalog_item_id: scarceItem.id,
        site_id: siteId,
        location_id: location.id,
        quantity_on_hand: 1,
      },
    });
    const draft = await createSalesOrderInvoice(1, 5, scarceItem.id);
    const sequenceBefore = await tenantPrisma.invoiceSequence.findFirstOrThrow({
      where: { year: calendarYearInTimeZone(new Date()) },
    });
    const ledgerBefore = await tenantPrisma.inventoryTransaction.count();

    await request(app.getHttpServer())
      .put(`/api/sales/invoices/${draft.id}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(409);

    const invoice = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: draft.id },
    });
    expect(invoice).toMatchObject({ status: 'DRAFT', invoice_number: null });
    expect(
      (
        await tenantPrisma.invoiceSequence.findFirstOrThrow({
          where: { year: calendarYearInTimeZone(new Date()) },
        })
      ).current,
    ).toBe(sequenceBefore.current);
    expect(await tenantPrisma.inventoryTransaction.count()).toBe(ledgerBefore);
    expect(
      (
        await tenantPrisma.inventoryStock.findFirstOrThrow({
          where: { catalog_item_id: scarceItem.id },
        })
      ).quantity_on_hand.toString(),
    ).toBe('1');
  });

  it('LI-03: rejects source-less sales invoice finalization', async () => {
    const invoice = await tenantPrisma.invoice.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: customerId,
        site_id: siteId,
        status: 'DRAFT',
        date: new Date(),
        due_date: new Date(),
        total_net: 10,
        total_tax: 2,
        total_gross: 12,
        items: {
          create: {
            tenant_id: tenant.tenantId,
            description: 'Legacy draft',
            quantity: 1,
            unit_price: 10,
            tax_rate: 20,
            line_total: 10,
          },
        },
      },
    });

    const response = await request(app.getHttpServer())
      .put(`/api/sales/invoices/${invoice.id}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(400);

    expect(response.body.code ?? response.body.message).toBeTruthy();
  });

  it('LI-04: master-data edits after issuance do not change stored snapshot', async () => {
    const draft = await createSalesOrderInvoice();

    await request(app.getHttpServer())
      .put(`/api/sales/invoices/${draft.id}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const before = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: draft.id },
    });

    const entity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
    });

    await tenantPrisma.legalEntity.update({
      where: { id: entity.id },
      data: {
        name: 'Changed Seller Name GmbH',
        payment_terms_text: 'Changed terms',
      },
    });
    await tenantPrisma.customer.update({
      where: { id: customerId },
      data: { first_name: 'Changed' },
    });

    const after = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: draft.id },
    });

    expect(after.snapshot).toEqual(before.snapshot);
    expect(
      (after.snapshot as { seller: { name: string } }).seller.name,
    ).not.toBe('Changed Seller Name GmbH');
  });

  it('AUT-3404: finalizes without an own payment text and freezes the standard text', async () => {
    await tenantPrisma.legalEntity.updateMany({
      where: { tenant_id: tenant.tenantId },
      data: { payment_terms_text: null },
    });
    const draft = await createSalesOrderInvoice();

    await request(app.getHttpServer())
      .put(`/api/sales/invoices/${draft.id}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const issued = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: draft.id },
    });
    const terms = (
      issued.snapshot as { payment_terms: { days: number; text: string } }
    ).payment_terms;
    expect(terms.text).toBe(
      `Zahlbar innerhalb von ${terms.days} Tagen ohne Abzug.`,
    );
  });

  it('LI-03: returns ACCOUNTING_MAPPING_INCOMPLETE when mapping is missing', async () => {
    const entity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
    });
    await tenantPrisma.legalEntityAccountingProfile.update({
      where: {
        tenant_id_legal_entity_id: {
          tenant_id: tenant.tenantId,
          legal_entity_id: entity.id,
        },
      },
      data: { mapping_rules: [] },
    });

    const draft = await createSalesOrderInvoice();

    const response = await request(app.getHttpServer())
      .put(`/api/sales/invoices/${draft.id}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(422);

    expect(response.body.code).toBe('ACCOUNTING_MAPPING_INCOMPLETE');
    expect(response.body).toMatchObject({
      lineNumber: expect.stringMatching(/^\d+$/),
      taxRate: expect.stringMatching(/^\d+\.\d{2}$/),
    });

    await seedReadySellerAndAccountingProfile(prisma, tenant.tenantId, {
      includeVehicleMargin: true,
    });
  });

  it('LI-02: workshop issue writes v2 seller snapshot from source site', async () => {
    const { invoice } = await createCompletedWorkshopDraftInvoice();

    const issueRes = await request(app.getHttpServer())
      .patch(`/api/invoices/${invoice.id}/issue`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const stored = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: issueRes.body.id },
      include: { items: true },
    });

    expect(stored.status).toBe('ISSUED');
    // AUT-1088: issue never persists a null due_date (workshop source).
    expect(stored.due_date).not.toBeNull();
    expect(stored.site_id).toBe(siteId);
    expect(stored.snapshot).toMatchObject({
      schema_version: 2,
      site_id: siteId,
      seller: {
        name: expect.stringContaining('GmbH'),
      },
    });
    expect(stored.items[0].accounting_snapshot).toMatchObject({
      sourceCategoryKey: FIXED_SOURCE_CATEGORY_KEYS.LABOR,
    });
  });

  it('LI-02: vehicle sale finalize writes v2 seller snapshot and margin block', async () => {
    const purchaseRes = await request(app.getHttpServer())
      .post('/api/vehicle-purchases')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        seller_type: 'VENDOR',
        vendor_id: vendorId,
        vin: vin(`SALE-${Date.now()}`),
        make: 'Volkswagen',
        model: 'Golf',
        year: 2018,
        purchase_price: 10000,
        tax_basis: 'DEALER_MARGIN',
      })
      .expect(201);

    const received = await request(app.getHttpServer())
      .post(`/api/vehicle-purchases/${purchaseRes.body.id}/receive`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);

    const saleRes = await request(app.getHttpServer())
      .post('/api/vehicle-sales')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        vehicle_id: received.body.vehicle_id,
        customer_id: customerId,
        sale_price: 12000,
      })
      .expect(201);

    const finalized = await request(app.getHttpServer())
      .post(`/api/vehicle-sales/${saleRes.body.id}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);

    const stored = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: finalized.body.invoice.id },
      include: { items: true },
    });

    // AUT-1088: vehicle-sale finalize never persists a null due_date.
    expect(stored.due_date).not.toBeNull();
    expect(stored.site_id).toBe(siteId);
    expect(stored.snapshot).toMatchObject({
      schema_version: 2,
      site_id: siteId,
      margin: expect.objectContaining({
        calculation_profile: 'vehicle-margin-v2',
      }),
    });
    expect(stored.items[0].accounting_snapshot).toMatchObject({
      sourceCategoryKey: FIXED_SOURCE_CATEGORY_KEYS.VEHICLE_MARGIN,
    });
  });

  it('LI-02: active site switch does not relabel a workshop draft seller on issue', async () => {
    const secondSite = await createSecondSite();
    const { invoice } = await createCompletedWorkshopDraftInvoice();

    await request(app.getHttpServer())
      .patch('/api/me/active-site')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ siteId: secondSite.id })
      .expect(200);

    const issueRes = await request(app.getHttpServer())
      .patch(`/api/invoices/${invoice.id}/issue`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(issueRes.body.site_id).toBe(siteId);
    expect(issueRes.body.snapshot).toBeUndefined();

    const issued = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: invoice.id },
      select: { snapshot: true },
    });
    expect(issued.snapshot).toMatchObject({
      schema_version: 2,
      site_id: siteId,
      template_version: 'invoice-brand-v1',
      branding: {
        schema_version: 1,
        renderer_version: 'invoice-brand-v1',
      },
    });
    const issuedSnapshot = issued.snapshot as {
      snapshot_created_at: string;
      branding: { resolved_at: string };
    };
    expect(issuedSnapshot.branding.resolved_at).toBe(
      issuedSnapshot.snapshot_created_at,
    );

    await request(app.getHttpServer())
      .patch('/api/me/active-site')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ siteId: siteId })
      .expect(200);
  });

  it('LI-03: rejects sales finalize for workshop-sourced drafts', async () => {
    const { invoice } = await createCompletedWorkshopDraftInvoice();

    const response = await request(app.getHttpServer())
      .put(`/api/sales/invoices/${invoice.id}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(400);

    expect(response.body.code).toBe('SOURCE_DOCUMENT_REQUIRED');
  });

  it('AUT-299: blocks sales finalize when seller identity is incomplete', async () => {
    const entity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
    });
    await tenantPrisma.legalEntity.update({
      where: { id: entity.id },
      data: { vat_id: null, tax_number: null },
    });

    const draft = await createSalesOrderInvoice();
    const sequenceBefore = await tenantPrisma.invoiceSequence.findMany();
    const stockBefore = await tenantPrisma.inventoryStock.findFirstOrThrow({
      where: { catalog_item_id: catalogItemId, site_id: siteId },
    });
    const order = await tenantPrisma.salesOrder.findFirstOrThrow({
      where: { id: draft.sales_order_id! },
    });

    const response = await request(app.getHttpServer())
      .put(`/api/sales/invoices/${draft.id}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(422);

    expect(response.body.code).toBe('SELLER_IDENTITY_INCOMPLETE');
    expect(response.body.missingFields).toContain('vat_id');

    const sequenceAfter = await tenantPrisma.invoiceSequence.findMany();
    expect(sequenceAfter).toEqual(sequenceBefore);

    const invoiceAfter = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: draft.id },
    });
    expect(invoiceAfter.status).toBe('DRAFT');
    expect(invoiceAfter.invoice_number).toBeNull();

    const stockAfter = await tenantPrisma.inventoryStock.findFirstOrThrow({
      where: { catalog_item_id: catalogItemId, site_id: siteId },
    });
    expect(stockAfter.quantity_on_hand).toEqual(stockBefore.quantity_on_hand);

    const orderAfter = await tenantPrisma.salesOrder.findFirstOrThrow({
      where: { id: order.id },
    });
    expect(orderAfter.status).toBe(order.status);

    await seedReadySellerAndAccountingProfile(prisma, tenant.tenantId, {
      includeVehicleMargin: true,
    });
  });

  it('AUT-299: allows sales finalize after seller identity is complete', async () => {
    await seedReadySellerAndAccountingProfile(prisma, tenant.tenantId, {
      includeVehicleMargin: true,
    });

    const draft = await createSalesOrderInvoice();

    const finalizeRes = await request(app.getHttpServer())
      .put(`/api/sales/invoices/${draft.id}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(finalizeRes.body.status).toBe('FINALIZED');
    expect(finalizeRes.body.invoice_number).toMatch(/^RE-/);
  });

  it('AUT-299: blocks workshop issue when customer identity is incomplete', async () => {
    // AUT-2479: an order can no longer be created for such a customer; a legacy gap is stripped afterwards.
    const { invoice } = await createCompletedWorkshopDraftInvoice();
    await tenantPrisma.customer.update({
      where: { id: customerId },
      data: { address_street: null },
    });
    const sequenceBefore = await tenantPrisma.invoiceSequence.findMany();

    // AUT-2461: the response clients receive goes through the production error filter.
    const filteredApp = await createE2eApp(undefined, {
      productionErrorFilter: true,
    });
    let response: request.Response;
    try {
      response = await request(filteredApp.getHttpServer())
        .patch(`/api/invoices/${invoice.id}/issue`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(422);
    } finally {
      await filteredApp.close();
    }

    expect(response.body.code).toBe('CUSTOMER_IDENTITY_INCOMPLETE');
    expect(response.body.missingFields).toContain('address_street');
    // Only stable field keys are exposed, no customer id or internals.
    expect(Object.keys(response.body).sort()).toEqual([
      'code',
      'error',
      'message',
      'missingFields',
      'statusCode',
    ]);
    expect(JSON.stringify(response.body)).not.toContain(customerId);

    const sequenceAfter = await tenantPrisma.invoiceSequence.findMany();
    expect(sequenceAfter).toEqual(sequenceBefore);

    const stored = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: invoice.id },
    });
    expect(stored.status).toBe('DRAFT');

    await tenantPrisma.customer.update({
      where: { id: customerId },
      data: { address_street: 'Kundenstraße 2' },
    });

    // AUT-2461: the same draft issues once the address is fixed, no regeneration needed.
    const reissued = await request(app.getHttpServer())
      .patch(`/api/invoices/${invoice.id}/issue`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(reissued.body.status).toBe('ISSUED');
    expect(reissued.body.invoice_number).toMatch(/^RE-/);
  });

  it('AUT-299: blocks sales finalize when fiscal period is locked', async () => {
    const draft = await createSalesOrderInvoice();

    // The API only accepts past lock dates (AUT-1639); seed the future lock directly.
    await seedTenantLockDate(
      tenantPrisma,
      tenant.tenantId,
      new Date('2099-12-31T00:00:00.000Z'),
    );

    try {
      const response = await request(app.getHttpServer())
        .put(`/api/sales/invoices/${draft.id}/finalize`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(422);

      expect(response.body.code).toBe('FISCAL_PERIOD_LOCKED');

      const invoiceAfter = await tenantPrisma.invoice.findFirstOrThrow({
        where: { id: draft.id },
      });
      expect(invoiceAfter.status).toBe('DRAFT');
    } finally {
      await seedTenantLockDate(tenantPrisma, tenant.tenantId, null);
    }
  });

  it('AUT-3314: a sales draft dated inside the fiscal lock is issued with today, the supply date stays on the draft day', async () => {
    const draft = await createSalesOrderInvoice();
    const dayMs = 24 * 60 * 60 * 1000;
    // Shortly before midnight UTC: already the next calendar day in the site time zone (off-by-one guard).
    const draftInstant = new Date(
      `${new Date(Date.now() - 10 * dayMs).toISOString().slice(0, 10)}T23:30:00.000Z`,
    );
    const draftDay = calendarDateInTimeZone(draftInstant);
    await tenantPrisma.invoice.updateMany({
      where: { id: draft.id },
      data: { date: draftInstant },
    });
    const lockDay = new Date(Date.now() - 5 * dayMs).toISOString().slice(0, 10);
    await seedTenantLockDate(
      tenantPrisma,
      tenant.tenantId,
      new Date(`${lockDay}T00:00:00.000Z`),
    );

    try {
      const response = await request(app.getHttpServer())
        .put(`/api/sales/invoices/${draft.id}/finalize`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      const today = calendarDateInTimeZone(new Date());
      const invoice = await tenantPrisma.invoice.findFirstOrThrow({
        where: { id: response.body.id },
      });
      expect(invoice.status).toBe('FINALIZED');
      expect(calendarDateInTimeZone(invoice.date)).toBe(today);
      expect(invoice.supply_date_from?.toISOString().slice(0, 10)).toBe(
        draftDay,
      );
      expect(invoice.supply_date_to?.toISOString().slice(0, 10)).toBe(draftDay);
      expect(invoice.due_date.toISOString().slice(0, 10) >= today).toBe(true);
      expect(invoice.snapshot).toMatchObject({ date: today });
    } finally {
      await seedTenantLockDate(tenantPrisma, tenant.tenantId, null);
    }
  });

  describe('AUT-3315: the invoice date is the day of issuing', () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const daysFromToday = (days: number) =>
      new Date(Date.now() + days * DAY_MS);
    const dayOf = (value: Date) => value.toISOString().slice(0, 10);

    /** A draft left lying: created weeks ago with the term counted from that day. */
    async function ageDraft(id: string, ageDays: number) {
      await tenantPrisma.invoice.updateMany({
        where: { id, tenant_id: tenant.tenantId },
        data: {
          date: daysFromToday(-ageDays),
          due_date: daysFromToday(14 - ageDays),
        },
      });
    }

    const load = (id: string) =>
      tenantPrisma.invoice.findFirstOrThrow({
        where: { id, tenant_id: tenant.tenantId },
      });

    const finalize = (id: string) =>
      request(app.getHttpServer())
        .put(`/api/sales/invoices/${id}/finalize`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

    const issue = (id: string) =>
      request(app.getHttpServer())
        .patch(`/api/invoices/${id}/issue`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

    async function expectIssuedToday(id: string) {
      const today = calendarDateInTimeZone(new Date());
      const invoice = await load(id);
      const snapshot = invoice.snapshot as { date: string; due_date: string };
      expect(calendarDateInTimeZone(invoice.date)).toBe(today);
      expect(snapshot.date).toBe(today);
      // The term of the seller or customer runs from today, so nothing is overdue at issue.
      expect(dayOf(invoice.due_date) > today).toBe(true);
      expect(dayOf(new Date(snapshot.due_date))).toBe(dayOf(invoice.due_date));

      const preview = await asBinary(
        request(app.getHttpServer())
          .get(`/api/invoices/${id}/preview`)
          .set('Authorization', `Bearer ${authToken}`),
      ).expect(200);
      expect(preview.headers['content-type']).toBe('application/pdf');
      const [year, month, day] = today.split('-');
      const { text } = await readPdfText(preview.body as Buffer);
      expect(text).toContain(`${day}.${month}.${year}`);
      return invoice;
    }

    it('sales order: an old draft gets today as date, due date, snapshot and document', async () => {
      const draft = await createSalesOrderInvoice();
      await ageDraft(draft.id, 22);

      await finalize(draft.id);

      const invoice = await expectIssuedToday(draft.id);
      expect(dayOf(invoice.supply_date_from!)).toBe(
        calendarDateInTimeZone(daysFromToday(-22)),
      );
    });

    it('workshop order: an old draft gets today as date, due date, snapshot and document', async () => {
      const { invoice: draft } = await createCompletedWorkshopDraftInvoice();
      await ageDraft(draft.id, 22);

      await issue(draft.id);

      await expectIssuedToday(draft.id);
    });

    it('keeps a due date set by hand', async () => {
      const draft = await createSalesOrderInvoice();
      const manualDay = dayOf(daysFromToday(30));
      const lines = await tenantPrisma.invoiceItem.findMany({
        where: { invoice_id: draft.id, tenant_id: tenant.tenantId },
      });
      await request(app.getHttpServer())
        .patch(`/api/sales/invoices/${draft.id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          customerId,
          dueDate: manualDay,
          items: lines.map((line) => ({
            catalogItemId: line.catalog_item_id,
            description: line.description,
            quantity: Number(line.quantity),
            unitPrice: Number(line.unit_price),
            taxRate: Number(line.tax_rate),
          })),
        })
        .expect(200);
      await ageDraft(draft.id, 22);
      await tenantPrisma.invoice.updateMany({
        where: { id: draft.id, tenant_id: tenant.tenantId },
        data: { due_date: new Date(`${manualDay}T12:00:00.000Z`) },
      });

      await finalize(draft.id);

      expect(dayOf((await load(draft.id)).due_date)).toBe(manualDay);
    });

    it('AUT-3328: refuses impossible years and asks to confirm unusual dates', async () => {
      const draft = await createSalesOrderInvoice();
      const lines = await tenantPrisma.invoiceItem.findMany({
        where: { invoice_id: draft.id, tenant_id: tenant.tenantId },
      });
      const patch = (dates: Record<string, string>) =>
        request(app.getHttpServer())
          .patch(`/api/sales/invoices/${draft.id}`)
          .set('Authorization', `Bearer ${authToken}`)
          .send({
            customerId,
            ...dates,
            items: lines.map((line) => ({
              catalogItemId: line.catalog_item_id,
              description: line.description,
              quantity: Number(line.quantity),
              unitPrice: Number(line.unit_price),
              taxRate: Number(line.tax_rate),
            })),
          });
      const put = (body: Record<string, unknown>) =>
        request(app.getHttpServer())
          .put(`/api/sales/invoices/${draft.id}/finalize`)
          .set('Authorization', `Bearer ${authToken}`)
          .send(body);

      const inACentury = dayOf(daysFromToday(36_525));
      const refused = await patch({ dueDate: inACentury }).expect(400);
      expect(refused.body.code).toBe('INVOICE_DATE_OUT_OF_RANGE');
      // The year 26, as a mistyped two-digit year arrives.
      const yearTwentySix = `0026${dayOf(daysFromToday(0)).slice(4)}`;
      await patch({ supplyDateFrom: yearTwentySix }).expect(400);

      await patch({ dueDate: dayOf(daysFromToday(200)) }).expect(200);
      const unconfirmed = await put({}).expect(409);
      expect(unconfirmed.body.code).toBe('INVOICE_DATES_UNCONFIRMED');
      await put({ confirmUnusualDates: true }).expect(200);
    });

    it('a higher invoice number never carries an earlier date', async () => {
      const older = await createSalesOrderInvoice();
      const newer = await createSalesOrderInvoice();
      await ageDraft(older.id, 22);
      await ageDraft(newer.id, 15);

      // Issued in the reverse order of the draft dates.
      await finalize(newer.id);
      await finalize(older.id);

      const [first, second] = [await load(newer.id), await load(older.id)];
      const sequence = (number: string) => Number(number.split('-')[2]);
      expect(sequence(second.invoice_number!)).toBeGreaterThan(
        sequence(first.invoice_number!),
      );
      expect(
        calendarDateInTimeZone(second.date) >=
          calendarDateInTimeZone(first.date),
      ).toBe(true);
    });
  });
});
