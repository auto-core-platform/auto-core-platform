import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  closeFinancePeriod,
  downloadAccountingExport,
} from './accounting-export-test-utils.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { installFakeInvoiceArchiveStorage } from './invoice-branding-archive-test-utils.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';

describe('Accounting export of a margin sale with trade-in (e2e, AUT-4361)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let authToken: string;
  let entityId: string;
  let vendorId: string;
  let buyerId: string;
  let day: string;
  let tradeInInvoiceId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    installFakeInvoiceArchiveStorage(app);
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'aut4361-export');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authToken = createTestAuthToken(app.get(AuthService), tenant);
    await seedSellerAndBuyer();
    tradeInInvoiceId = await sellWithTradeInAndCredit();
  });

  afterAll(async () => {
    if (tenantId) {
      await basePrisma.$executeRawUnsafe(
        'DELETE FROM "invoice_brand_asset_references" WHERE "tenant_id" = $1',
        tenantId,
      );
      await prisma.documentBrandProfile.deleteMany();
      await prisma.documentBrandAsset.deleteMany();
      await prisma.accountingExport.deleteMany();
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  const api = () => request(app.getHttpServer());
  const bearer = () => `Bearer ${authToken}`;
  const post = (path: string, body?: object) =>
    api().post(`/api${path}`).set('Authorization', bearer()).send(body);

  async function seedSellerAndBuyer() {
    const { entity } = await seedReadySellerAndAccountingProfile(
      prisma,
      tenantId,
      { countryIso: 'DE', taxRate: '19.00', includeVehicleMargin: true },
    );
    await prisma.legalEntity.update({
      where: { id: entity.id },
      data: { country_iso: 'DE' },
    });
    await prisma.legalEntityAccountingProfile.updateMany({
      where: { legal_entity_id: entity.id },
      data: {
        is_enabled: true,
        chart: 'SKR03',
        fiscal_year_start_month: 1,
        serializer_params: {
          marginScheme: { enabled: true, vatAccount: '1776' },
          // AUT-4417: the received purchases are booked too.
          vehiclePurchaseStockAccount: '3200',
          vehiclePurchaseSellerAccount: '70000',
          // AUT-4528: the sold cars leave the stock account.
          vehicleCostOfSaleAccount: '5200',
        },
      },
    });
    const vendor = await prisma.vendor.create({
      data: {
        tenant_id: tenantId,
        name: 'Demo Vehicle Vendor',
        email: 'vendor-4361@test.invalid',
        account_number: '70001',
      },
    });
    const buyer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Demo',
        last_name: 'Buyer',
        email: 'buyer-4361@test.invalid',
        type: 'PRIVATE',
        address_street: 'Musterweg 1',
        address_zip: '10115',
        address_city: 'Berlin',
        address_country: 'DE',
      },
    });

    entityId = entity.id;
    vendorId = vendor.id;
    buyerId = buyer.id;
  }

  async function createDraftSale(vin: string) {
    const purchase = await post('/vehicle-purchases', {
      seller_type: 'VENDOR',
      vendor_id: vendorId,
      vin,
      make: 'Volkswagen',
      model: 'Golf',
      year: 2018,
      purchase_price: 10000,
      tax_basis: 'DEALER_MARGIN',
    }).expect(201);
    const received = await post(
      `/vehicle-purchases/${purchase.body.id}/receive`,
    ).expect(201);
    const sale = await post('/vehicle-sales', {
      vehicle_id: received.body.vehicle_id,
      customer_id: buyerId,
      sale_price: 20000,
    }).expect(201);
    return sale.body.id as string;
  }

  /** Finalizes a sale with trade-in, receives the trade-in car and credits the sale in full. */
  async function sellWithTradeInAndCredit() {
    const saleId = await createDraftSale('WVWAUT43610000001');
    const tradeIn = await api()
      .put(`/api/vehicle-sales/${saleId}/trade-in`)
      .set('Authorization', bearer())
      .send({
        allowance: 15000,
        vin: 'TRDNB000000004361',
        make: 'Skoda',
        model: 'Octavia',
        year: 2016,
        mileage: 98000,
      })
      .expect(200);
    const finalized = await post(`/vehicle-sales/${saleId}/finalize`).expect(
      201,
    );
    // The trade-in car also enters stock through its own purchase.
    await post(
      `/vehicle-purchases/${tradeIn.body.trade_in_purchase.id}/receive`,
    ).expect(201);

    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { id: finalized.body.invoice.id },
      select: { id: true, date: true, invoice_number: true },
    });
    day = invoice.date.toISOString().slice(0, 10);
    const credit = await post(`/invoices/${invoice.id}/credit-notes`, {
      date: day,
      reason: 'Customer return',
      mode: 'FULL',
    }).expect(201);
    await post(`/credit-notes/${credit.body.id}/finalize`, {
      expectedVersion: 1,
      idempotencyKey: `aut4361-${credit.body.id}`,
    }).expect(201);
    return invoice.id;
  }

  async function exportedLines(previewHash: string, profileVersion: number) {
    const run = await post('/finance/accounting-exports', {
      legalEntityId: entityId,
      dateFrom: day,
      dateTo: day,
      previewHash,
      profileVersion,
      idempotencyKey: `aut4361-run-${previewHash.slice(0, 32)}`,
      acknowledgeOverlap: true,
    }).expect(201);
    const file = await downloadAccountingExport(app, run.body.id, authToken);
    return file
      .toString('latin1')
      .trimEnd()
      .split('\r\n')
      .slice(2)
      .map((line) => {
        const fields = line.split(';');
        return [fields[0], fields[1], fields[7]].join(' ');
      })
      .sort();
  }

  async function preview() {
    const response = await post('/finance/accounting-exports/preview', {
      legalEntityId: entityId,
      dateFrom: day,
      dateTo: day,
    }).expect(200);
    return response.body;
  }

  const vehiclePurchaseLine = '10000,00 "S" 70001';
  // AUT-4528: cost of sale against the stock account.
  const costOfSaleLine = '10000,00 "S" 3200';
  // AUT-4528: the received trade-in moves from the trade-in account to the stock account.
  const tradeInPurchaseLine = '15000,00 "S" 3980';

  it('names the setting while the trade-in account is missing', async () => {
    await closeFinancePeriod(basePrisma, tenantId, day);

    const blocked = await preview();

    expect(blocked.canGenerate).toBe(false);
    expect(blocked.blockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'TRADE_IN_ACCOUNT_MISSING',
          documentId: tradeInInvoiceId,
          message: expect.stringContaining('marginScheme.tradeInAccount'),
        }),
      ]),
    );
  });

  // DE margin VAT of 20,000 - 10,000 purchase price at 19 % (AUT-3568).
  const tradeInSaleLines = [
    '18403,36 "S" 8600',
    '1596,64 "S" 1776',
    '15000,00 "H" 3980',
    '18403,36 "H" 8600',
    '1596,64 "H" 1776',
  ];

  it('AUT-3583: books the sale, the trade-in offset once and the credit note once the account is set', async () => {
    const profile = await api()
      .get(`/api/legal-entities/${entityId}/accounting-profile`)
      .set('Authorization', bearer())
      .expect(200);
    await api()
      .patch(`/api/legal-entities/${entityId}/accounting-profile`)
      .set('Authorization', bearer())
      .send({
        expectedVersion: profile.body.version,
        serializerParams: { marginScheme: { tradeInAccount: '3980' } },
      })
      .expect(200);

    const ready = await preview();

    expect(ready.blockers).toEqual([]);
    // Margin VAT is the figure frozen on the document. The trade-in account has one
    // posting per document, and the received trade-in clears it onto the stock account.
    // The bought car is booked once against its vendor (AUT-4417).
    expect(
      await exportedLines(ready.previewHash, ready.profileVersion),
    ).toEqual(
      [
        ...tradeInSaleLines,
        tradeInPurchaseLine,
        vehiclePurchaseLine,
        costOfSaleLine,
      ].sort(),
    );
  });

  it('books a sale without trade-in without a trade-in posting', async () => {
    // Stock moves need an open period; close it again for the export.
    await seedTenantLockDate(prisma, tenantId, null);
    const saleId = await createDraftSale('WVWAUT43610000002');
    await post(`/vehicle-sales/${saleId}/finalize`).expect(201);

    await closeFinancePeriod(basePrisma, tenantId, day);

    const ready = await preview();

    expect(ready.blockers).toEqual([]);
    expect(
      await exportedLines(ready.previewHash, ready.profileVersion),
    ).toEqual(
      // Only the new sale: what the first run wrote is never written again (AUT-4672).
      [
        vehiclePurchaseLine,
        costOfSaleLine,
        '18403,36 "S" 8600',
        '1596,64 "S" 1776',
      ].sort(),
    );
  });

  it('AUT-4507: exports a standard-VAT sale with trade-in, balanced against the open amount', async () => {
    await seedTenantLockDate(prisma, tenantId, null);
    const saleId = await createDraftSale('WVWAUT45070000001');
    await api()
      .put(`/api/vehicle-sales/${saleId}/margin-waiver`)
      .set('Authorization', bearer())
      .send({ waived: true })
      .expect(200);
    const tradeIn = await api()
      .put(`/api/vehicle-sales/${saleId}/trade-in`)
      .set('Authorization', bearer())
      .send({
        allowance: 8000,
        vin: 'TRDNB000000004507',
        make: 'Skoda',
        model: 'Octavia',
        year: 2016,
      })
      .expect(200);
    const finalized = await post(`/vehicle-sales/${saleId}/finalize`).expect(
      201,
    );
    await post(
      `/vehicle-purchases/${tradeIn.body.trade_in_purchase.id}/receive`,
    ).expect(201);
    await closeFinancePeriod(basePrisma, tenantId, day);

    const ready = await preview();

    expect(ready.blockers).toEqual([]);
    const added = await exportedLines(ready.previewHash, ready.profileVersion);
    // Sale at the full price on the revenue account, the car on the trade-in account.
    // The sold stock car is booked against its vendor (AUT-4417), the trade-in against 3980.
    expect(added).toHaveLength(5);
    expect(added).toEqual(
      expect.arrayContaining([
        vehiclePurchaseLine,
        costOfSaleLine,
        expect.stringMatching(/^20000,00 "S" \d+$/),
        '8000,00 "H" 3980',
        '8000,00 "S" 3980',
      ]),
    );
    const settlement = await api()
      .get(`/api/invoices/${finalized.body.invoice.id}/settlement`)
      .set('Authorization', bearer())
      .expect(200);
    expect(settlement.body.outstanding).toBe('12000.00');
  });

  it('AUT-4882: WHEN a file holds a credited down payment on the trade-in account THEN the reversal takes back that row', async () => {
    await seedTenantLockDate(prisma, tenantId, null);
    const profile = await prisma.legalEntityAccountingProfile.findFirstOrThrow({
      where: { legal_entity_id: entityId },
    });
    await prisma.legalEntityAccountingProfile.updateMany({
      where: { legal_entity_id: entityId },
      data: {
        serializer_params: {
          ...(profile.serializer_params as object),
          // The transfer itself comes from the bank statement and is not in the file.
          customerPaymentSource: 'BANK_STATEMENT',
        },
      },
    });
    const saleId = await createDraftSale(
      `WVWAUT4882${randomUUID().slice(0, 7).toUpperCase()}`,
    );
    const downPayment = await post('/down-payments', {
      vehicleSaleId: saleId,
      amount: 1000,
    }).expect(201);
    await post(`/invoices/${downPayment.body.invoiceId}/transfer-payments`, {
      amount: '1000.00',
      bookingDate: day,
      reference: 'Down payment',
      idempotencyKey: randomUUID(),
    }).expect(201);
    const sale = await post(`/vehicle-sales/${saleId}/finalize`).expect(201);
    const draft = await post(`/invoices/${sale.body.invoice.id}/credit-notes`, {
      date: day,
      reason: 'Customer return',
      mode: 'FULL',
    }).expect(201);
    const credit = await post(`/credit-notes/${draft.body.id}/finalize`, {
      expectedVersion: 1,
      idempotencyKey: `aut4882-${draft.body.id}`,
    }).expect(201);
    await closeFinancePeriod(basePrisma, tenantId, day);

    const ready = await preview();

    expect(ready.blockers).toEqual([]);
    const lines = await exportedLines(ready.previewHash, ready.profileVersion);
    expect(lines).toEqual(
      expect.arrayContaining(['1000,00 "H" 8600', '1000,00 "S" 8600']),
    );
    expect(lines.filter((line) => line.endsWith(' 3980'))).toEqual([]);

    // The file as it was written before the fix: the credited down payment on the trade-in account.
    const run = await prisma.accountingExport.findFirstOrThrow({
      where: {
        document_manifest: { array_contains: [{ id: credit.body.id }] },
      },
    });
    const before = Buffer.from(run.file_bytes).toString('latin1');
    const after = before
      .split('\r\n')
      .map((line) =>
        line.startsWith('1000,00;"S"') && line.includes('"Gutschrift ')
          ? line.replace(';8600;', ';3980;')
          : line,
      )
      .join('\r\n');
    expect(after).not.toBe(before);
    await prisma.accountingExport.update({
      where: { id: run.id },
      data: { file_bytes: new Uint8Array(Buffer.from(after, 'latin1')) },
    });
    await seedTenantLockDate(prisma, tenantId, null);
    await post(`/credit-notes/${credit.body.id}/reversal`, {
      expectedVersion: credit.body.version,
    }).expect(201);
    await closeFinancePeriod(basePrisma, tenantId, day);

    const next = await preview();
    expect(next.blockers).toEqual([]);
    const reversal = await exportedLines(next.previewHash, next.profileVersion);
    expect(reversal).toContain('1000,00 "H" 3980');
    expect(reversal).not.toContain('1000,00 "H" 8600');
  });

  /** A credited sale with a received 3,600.00 trade-in, taken back with this choice. */
  async function takeBackSale(tradeInChoice: 'KEEP' | 'RETURN') {
    await seedTenantLockDate(prisma, tenantId, null);
    const suffix = randomUUID().slice(0, 7).toUpperCase();
    const saleId = await createDraftSale(`WVWAUT4883${suffix}`);
    const tradeIn = await api()
      .put(`/api/vehicle-sales/${saleId}/trade-in`)
      .set('Authorization', bearer())
      .send({
        allowance: 3600,
        vin: `TRDAUT4883${suffix}`,
        make: 'Skoda',
        model: 'Octavia',
        year: 2016,
      })
      .expect(200);
    const sale = await post(`/vehicle-sales/${saleId}/finalize`).expect(201);
    await post(
      `/vehicle-purchases/${tradeIn.body.trade_in_purchase.id}/receive`,
    ).expect(201);
    const draft = await post(`/invoices/${sale.body.invoice.id}/credit-notes`, {
      date: day,
      reason: 'Customer return',
      mode: 'FULL',
    }).expect(201);
    await post(`/credit-notes/${draft.body.id}/finalize`, {
      expectedVersion: 1,
      idempotencyKey: `aut4883-${draft.body.id}`,
    }).expect(201);
    const exportNow = async () => {
      await closeFinancePeriod(basePrisma, tenantId, day);
      const ready = await preview();
      expect(ready.blockers).toEqual([]);
      const lines = await exportedLines(
        ready.previewHash,
        ready.profileVersion,
      );
      return lines.filter((line) => line.startsWith('3600,00 '));
    };
    const withSale = await exportNow();
    await seedTenantLockDate(prisma, tenantId, null);
    await post(`/vehicle-sales/${saleId}/reverse`, {
      trade_in: tradeInChoice,
    }).expect(201);
    return { withSale, exportNow };
  }

  it('AUT-4883: WHEN an exported sale is taken back and the trade-in returned THEN one later file takes its value back once', async () => {
    const { withSale, exportNow } = await takeBackSale('RETURN');
    // The offset of the sale and the receipt of the traded-in car.
    expect(withSale).toEqual(['3600,00 "H" 3980', '3600,00 "S" 3980']);

    // The receipt is cancelled (H) and the offset taken back (S).
    expect(await exportNow()).toEqual(['3600,00 "H" 3980', '3600,00 "S" 3980']);

    const again = await preview();
    expect(again.documentCount).toBe(0);
  });

  it('AUT-4883: WHEN the trade-in is kept THEN the take-back adds no row for it', async () => {
    const { exportNow } = await takeBackSale('KEEP');

    expect(await exportNow()).toEqual([]);
  });
});
