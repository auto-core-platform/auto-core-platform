import type { INestApplication } from '@nestjs/common';
import { Readable } from 'node:stream';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import {
  inspectPdf,
  installTypst,
} from '../src/pdf-typst/typst-pdf.spec.support.js';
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

describe('Trade-in worth less at the handover (e2e, AUT-4602)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let authToken: string;
  let entityId: string;
  let vendorId: string;
  let buyerId: string;
  let day: string;
  const files = new Map<string, Buffer>();

  beforeAll(async () => {
    installTypst();
    app = await createE2eApp();
    installFakeInvoiceArchiveStorage(app);
    keepFilesInMemory();
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'aut4602-value');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authToken = createTestAuthToken(app.get(AuthService), tenant);
    await seedSellerAndBuyer();
  }, 180_000);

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

  function keepFilesInMemory() {
    const storage = app.get(PdfStorage);
    jest
      .spyOn(storage, 'publishImmutableObject')
      .mockImplementation((input) => {
        files.set(input.key, Buffer.from(input.body));
        return Promise.resolve({} as never);
      });
    jest.spyOn(storage, 'getPdfStream').mockImplementation((input) => {
      const body = files.get(input.key)!;
      return Promise.resolve({
        bucket: input.bucket ?? '',
        key: input.key,
        stream: Readable.from([body]),
        contentType: 'image/png',
        contentLength: body.length,
      });
    });
  }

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
          marginScheme: {
            enabled: true,
            vatAccount: '1776',
            tradeInAccount: '3980',
          },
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
        email: 'vendor-4602@test.invalid',
        account_number: '70001',
      },
    });
    const buyer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Demo',
        last_name: 'Buyer',
        email: 'buyer-4602@test.invalid',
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

  const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
  const put = (path: string, body: object) =>
    api().put(`/api${path}`).set('Authorization', bearer()).send(body);
  const get = (path: string) =>
    api().get(`/api${path}`).set('Authorization', bearer());

  let serial = 0;
  const nextVin = (prefix: string) =>
    `${prefix}4602${String(++serial).padStart(17 - prefix.length - 4, '0')}`;

  /** A 20,000 sale with an 8,000 trade-in that was agreed at 60,000 km. */
  async function draftWithTradeIn(actualValue?: number) {
    const purchase = await post('/vehicle-purchases', {
      seller_type: 'VENDOR',
      vendor_id: vendorId,
      vin: nextVin('WVWAUT'),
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
    const saleId = sale.body.id as string;
    const tradeIn = await put(`/vehicle-sales/${saleId}/trade-in`, {
      allowance: 8000,
      actual_value: actualValue,
      vin: nextVin('TRDNB0'),
      make: 'Skoda',
      model: 'Octavia',
      year: 2016,
      mileage: 60000,
      agreed_condition: 'No damage',
    }).expect(200);
    return {
      saleId,
      purchaseId: tradeIn.body.trade_in_purchase.id as string,
    };
  }

  async function invoiceWithTradeIn(options: { receive: boolean }) {
    const draft = await draftWithTradeIn();
    const finalized = await post(
      `/vehicle-sales/${draft.saleId}/finalize`,
    ).expect(201);
    if (options.receive) {
      await post(`/vehicle-purchases/${draft.purchaseId}/receive`).expect(201);
    }
    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { id: finalized.body.invoice.id },
    });
    day = invoice.date.toISOString().slice(0, 10);
    return { ...draft, invoice };
  }

  const valuePath = (saleId: string) =>
    `/vehicle-sales/${saleId}/trade-in-value`;

  const propose = (saleId: string, value: number) =>
    api()
      .post(`/api${valuePath(saleId)}/proposals`)
      .set('Authorization', bearer())
      .field('new_value', String(value))
      .field('reason', 'Hail damage')
      .attach('photos', PNG, 'hail.png');

  const sign = (saleId: string, revaluationId: string) =>
    api()
      .post(`/api${valuePath(saleId)}/proposals/${revaluationId}/signature`)
      .set('Authorization', bearer())
      .attach('signature', PNG, 'signature.png');

  const outstanding = async (invoiceId: string) =>
    (await get(`/invoices/${invoiceId}/settlement`).expect(200)).body
      .outstanding as string;

  const purchasePrice = async (id: string) =>
    (
      await prisma.vehiclePurchase.findFirstOrThrow({ where: { id } })
    ).purchase_price.toFixed(2);

  async function exportRun() {
    await closeFinancePeriod(basePrisma, tenantId, day);
    const ready = await post('/finance/accounting-exports/preview', {
      legalEntityId: entityId,
      dateFrom: day,
      dateTo: day,
    }).expect(200);
    expect(ready.body.blockers).toEqual([]);
    // AUT-4672: nothing new to export once every booking is in a file.
    if (ready.body.rowCount === 0) {
      await seedTenantLockDate(prisma, tenantId, null);
      return [];
    }
    const run = await post('/finance/accounting-exports', {
      legalEntityId: entityId,
      dateFrom: day,
      dateTo: day,
      previewHash: ready.body.previewHash,
      profileVersion: ready.body.profileVersion,
      idempotencyKey: `aut4602-${(ready.body.previewHash as string).slice(0, 32)}`,
      acknowledgeOverlap: true,
    }).expect(201);
    const file = await downloadAccountingExport(app, run.body.id, authToken);
    await seedTenantLockDate(prisma, tenantId, null);
    return file
      .toString('latin1')
      .trimEnd()
      .split('\r\n')
      .slice(2)
      .map((line) => {
        const fields = line.split(';');
        // Amount, side, account, counter account.
        return [fields[0], fields[1], fields[6], fields[7]].join(' ');
      });
  }

  it('AUT-4601: with a loan, a new value only takes back the seller part', async () => {
    const draft = await draftWithTradeIn();
    await put(`/vehicle-purchases/${draft.purchaseId}/loan`, {
      bank: 'Demo Bank',
      contract_number: 'LOAN-1',
      amount: 5000,
    }).expect(200);
    const finalized = await post(
      `/vehicle-sales/${draft.saleId}/finalize`,
    ).expect(201);
    const invoiceId = finalized.body.invoice.id as string;
    expect(await outstanding(invoiceId)).toBe('17000.00');
    const agree = async (value: number) => {
      const proposed = await propose(draft.saleId, value).expect(201);
      await sign(draft.saleId, proposed.body.revaluations[0].id).expect(201);
      return outstanding(invoiceId);
    };

    expect(await agree(6800)).toBe('18200.00');
    // Below the loan nothing is credited any more, also for a further change.
    expect(await agree(4000)).toBe('20000.00');
    expect(await agree(3000)).toBe('20000.00');
  });

  it('AUT-4791: names no open amount and prints no statement while the loan amount is unknown', async () => {
    const sold = await invoiceWithTradeIn({ receive: false });
    const proposed = await propose(sold.saleId, 6800).expect(201);
    await sign(sold.saleId, proposed.body.revaluations[0].id).expect(201);

    await put(`/vehicle-purchases/${sold.purchaseId}/loan`, {
      bank: 'Demo Bank',
      contract_number: 'LOAN-2',
    }).expect(200);

    const state = await get(valuePath(sold.saleId)).expect(200);
    expect(state.body).toMatchObject({
      open_amount: null,
      loan_amount_missing: true,
    });
    const statement = await get(
      `${valuePath(sold.saleId)}/statement/pdf`,
    ).expect(422);
    expect(statement.body.code).toBe(
      'VEHICLE_SALE_TRADE_IN_LOAN_AMOUNT_UNKNOWN',
    );
  });

  it('books 6,800 after the invoice: 1,200 more owed, VAT unchanged, exported once', async () => {
    const sold = await invoiceWithTradeIn({ receive: true });
    expect(await outstanding(sold.invoice.id)).toBe('12000.00');
    // The invoice and the purchase are already in the books.
    await exportRun();

    const arrived = await put(`${valuePath(sold.saleId)}/arrival`, {
      mileage: 72000,
    }).expect(200);
    expect(arrived.body.trade_in).toMatchObject({
      agreed_mileage: 60000,
      arrival_mileage: 72000,
      mileage_difference: 12000,
    });
    await prisma.vehiclePurchase.update({
      where: { id: sold.purchaseId },
      data: { loan_open: true, loan_bank: 'Demo Bank', loan_amount: 5000 },
    });

    // A proposal alone changes nothing.
    const proposed = await propose(sold.saleId, 6800).expect(201);
    const [proposal] = proposed.body.revaluations;
    expect(proposal).toMatchObject({ status: 'PROPOSED', photo_count: 1 });
    expect(proposal.loan_split).toMatchObject({
      to_bank: '5000.00',
      remainder: '1800.00',
    });
    expect(await outstanding(sold.invoice.id)).toBe('12000.00');
    expect(await purchasePrice(sold.purchaseId)).toBe('8000.00');
    const unsigned = await post(
      `${valuePath(sold.saleId)}/proposals/${proposal.id}/signature`,
    ).expect(422);
    expect(unsigned.body.code).toBe('VEHICLE_TRADE_IN_SIGNATURE_REQUIRED');

    const signed = await sign(sold.saleId, proposal.id).expect(201);

    expect(signed.body.open_amount).toBe('13200.00');
    expect(signed.body.trade_in.loan_split).toMatchObject({
      remainder: '1800.00',
    });
    expect(await outstanding(sold.invoice.id)).toBe('13200.00');
    expect(await purchasePrice(sold.purchaseId)).toBe('6800.00');
    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { id: sold.invoice.id },
    });
    expect(invoice.total_tax).toEqual(sold.invoice.total_tax);
    expect(invoice.snapshot).toEqual(sold.invoice.snapshot);
    const ledger = await prisma.vehicleLedgerEntry.findMany({
      where: { vehicle_purchase_id: sold.purchaseId },
    });
    expect(
      ledger.reduce((sum, row) => sum + Number(row.amount), 0),
    ).toBeCloseTo(6800, 2);
    const car = await prisma.vehiclePurchase.findFirstOrThrow({
      where: { id: sold.purchaseId },
      include: { vehicle: true },
    });
    expect(car.vehicle?.stock_cost_basis?.toFixed(2)).toBe('6800.00');

    const correction = await exportRun();
    // The customer owes 1,200 out of the trade-in account, which the stock account gives back.
    expect(correction.filter((line) => line.startsWith('1200,00'))).toEqual([
      expect.stringMatching(/^1200,00 "S" \d+ 3980$/),
      '1200,00 "S" 3980 3200',
    ]);
    const again = await exportRun();
    expect(again.filter((line) => line.startsWith('1200,00'))).toEqual([]);

    const statement = await get(`${valuePath(sold.saleId)}/statement/pdf`)
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const { pages } = await inspectPdf(statement.body as Buffer);
    const text = pages
      .map((page) => page.text)
      .join(' ')
      .replace(/\s+/g, ' ');
    expect(text).toContain(sold.invoice.invoice_number!);
    expect(text).toContain('13.200,00');
    await get(
      `${valuePath(sold.saleId)}/revaluations/${proposal.id}/files/signature`,
    ).expect(200);
  }, 120_000);

  it('changes the draft before the invoice, and a car booked in later costs the new value', async () => {
    const draft = await draftWithTradeIn();
    await put(`${valuePath(draft.saleId)}/arrival`, { mileage: 72000 }).expect(
      200,
    );
    const proposed = await propose(draft.saleId, 6800).expect(201);

    const signed = await sign(
      draft.saleId,
      proposed.body.revaluations[0].id,
    ).expect(201);

    expect(signed.body.open_amount).toBeNull();
    expect(signed.body.revaluations).toEqual([
      // Agreed before the invoice: the card offers no statement for it (AUT-4602).
      expect.objectContaining({
        status: 'APPLIED',
        old_value: '8000.00',
        invoiced: false,
      }),
    ]);
    const sale = await get(`/vehicle-sales/${draft.saleId}`).expect(200);
    expect(Number(sale.body.amount_due_preview)).toBe(13200);
    const received = await post(
      `/vehicle-purchases/${draft.purchaseId}/receive`,
    ).expect(201);
    const vehicle = await prisma.vehicle.findFirstOrThrow({
      where: { id: received.body.vehicle_id },
    });
    expect(vehicle.mileage).toBe(72000);
    expect(vehicle.stock_cost_basis?.toFixed(2)).toBe('6800.00');
  });

  it('refuses a higher value', async () => {
    const draft = await draftWithTradeIn();
    const response = await propose(draft.saleId, 8000).expect(422);
    expect(response.body.code).toBe('VEHICLE_TRADE_IN_VALUE_NOT_LOWER');
  });

  it('refuses the change once the traded-in car is sold', async () => {
    const sold = await invoiceWithTradeIn({ receive: true });
    const { vehicle_id: vehicleId } =
      await prisma.vehiclePurchase.findFirstOrThrow({
        where: { id: sold.purchaseId },
      });
    await prisma.vehicle.update({
      where: { id: vehicleId! },
      data: { stock_status: 'SOLD' },
    });

    const state = await get(valuePath(sold.saleId)).expect(200);
    expect(state.body.blocked_code).toBe('VEHICLE_TRADE_IN_CAR_SOLD');
    const refused = await propose(sold.saleId, 6800).expect(409);
    expect(refused.body.code).toBe('VEHICLE_TRADE_IN_CAR_SOLD');
  });

  it('takes the trade-in out without agreement: the full amount is owed', async () => {
    const sold = await invoiceWithTradeIn({ receive: false });

    const response = await post(`${valuePath(sold.saleId)}/take-out`, {
      reason: 'No agreement',
    }).expect(201);

    expect(response.body.open_amount).toBe('20000.00');
    expect(response.body.trade_in).toBeNull();
    expect(response.body.revaluations).toEqual([
      expect.objectContaining({ kind: 'TAKEN_OUT', difference: '8000.00' }),
    ]);
    const purchase = await prisma.vehiclePurchase.findFirstOrThrow({
      where: { id: sold.purchaseId },
    });
    expect(purchase.status).toBe('CANCELLED');
    const correction = await exportRun();
    expect(
      correction.filter((line) => line.startsWith('8000,00')),
    ).toContainEqual(expect.stringMatching(/^8000,00 "S" \d+ 3980$/));
  });

  // Last: its invoice carries an Austrian seller, which the DE exports above cannot take.
  it('AUT-4240: AT refuses a new value once invoiced, and drops the actual value below it before', async () => {
    const { vat_id } = await prisma.legalEntity.findFirstOrThrow({
      where: { id: entityId },
    });
    // An Austrian seller invoices only with a VAT ID.
    const setCountry = (country_iso: 'AT' | 'DE', vatId: string | null) =>
      prisma.legalEntity.update({
        where: { id: entityId },
        data: { country_iso, vat_id: vatId },
      });
    await setCountry('AT', 'ATU12345678');
    try {
      const draft = await draftWithTradeIn(6000);
      await post(`/vehicle-sales/${draft.saleId}/finalize`).expect(201);
      await post(`/vehicle-purchases/${draft.purchaseId}/receive`).expect(201);
      const booked = async () => {
        const rows = await prisma.vehicleLedgerEntry.findMany({
          where: { vehicle_purchase_id: draft.purchaseId },
        });
        const car = await prisma.vehiclePurchase.findFirstOrThrow({
          where: { id: draft.purchaseId },
          include: { vehicle: true },
        });
        const sum = (type: string) =>
          rows
            .filter((row) => row.entry_type === type)
            .reduce((total, row) => total + Number(row.amount), 0);
        return {
          purchasePrice: sum('PURCHASE'),
          excess: sum('ADJUSTMENT'),
          stockCost: Number(car.vehicle!.stock_cost_basis),
        };
      };
      const agree = async (value: number) => {
        const proposed = await propose(draft.saleId, value).expect(201);
        await sign(draft.saleId, proposed.body.revaluations[0].id).expect(201);
        return booked();
      };

      expect(await booked()).toEqual({
        purchasePrice: 6000,
        excess: 2000,
        stockCost: 8000,
      });
      // The invoiced margin VAT holds the excess, so neither a new value nor a take-out is possible.
      const state = await get(valuePath(draft.saleId)).expect(200);
      expect(state.body.blocked_code).toBe(
        'VEHICLE_TRADE_IN_VALUE_IN_MARGIN_VAT',
      );
      const proposal = await propose(draft.saleId, 7000).expect(409);
      expect(proposal.body.code).toBe('VEHICLE_TRADE_IN_VALUE_IN_MARGIN_VAT');
      const takeOut = await post(`${valuePath(draft.saleId)}/take-out`, {
        reason: 'No agreement',
      }).expect(409);
      expect(takeOut.body.code).toBe('VEHICLE_TRADE_IN_VALUE_IN_MARGIN_VAT');
      expect(await booked()).toEqual({
        purchasePrice: 6000,
        excess: 2000,
        stockCost: 8000,
      });

      // Before the invoice a new value below the actual one replaces it, also for a booked-in car.
      for (const receiveFirst of [false, true]) {
        const open = await draftWithTradeIn(6000);
        const receive = () =>
          post(`/vehicle-purchases/${open.purchaseId}/receive`).expect(201);
        if (receiveFirst) await receive();
        const lower = await propose(open.saleId, 5000).expect(201);
        await sign(open.saleId, lower.body.revaluations[0].id).expect(201);
        const finalized = await post(
          `/vehicle-sales/${open.saleId}/finalize`,
        ).expect(201);
        // (20000 - 10000) / 6: nothing of the sale price is excess any more.
        expect(Number(finalized.body.invoice.total_tax)).toBeCloseTo(
          1666.67,
          2,
        );
        if (!receiveFirst) await receive();
        const car = await prisma.vehiclePurchase.findFirstOrThrow({
          where: { id: open.purchaseId },
          include: { vehicle: true, ledger_entries: true },
        });
        expect(car.trade_in_actual_value).toBeNull();
        expect(car.vehicle!.stock_cost_basis?.toFixed(2)).toBe('5000.00');
        expect(
          car.ledger_entries
            .filter((row) => row.entry_type === 'PURCHASE')
            .reduce((total, row) => total + Number(row.amount), 0),
        ).toBeCloseTo(5000, 2);
      }
    } finally {
      await setCountry('DE', vat_id);
    }
  });

  it('AUT-3586: undoing an early intake leaves no value entry of that car on the sale', async () => {
    const draft = await draftWithTradeIn();
    await post(`/vehicle-purchases/${draft.purchaseId}/receive`).expect(201);
    const signed = await propose(draft.saleId, 7000).expect(201);
    await sign(draft.saleId, signed.body.revaluations[0].id).expect(201);
    await propose(draft.saleId, 6000).expect(201);

    await api()
      .delete(`/api/vehicle-sales/${draft.saleId}/trade-in`)
      .set('Authorization', bearer())
      .expect(200);
    await put(`/vehicle-sales/${draft.saleId}/trade-in`, {
      allowance: 5000,
      vin: nextVin('TRDNB0'),
      make: 'Fiat',
      model: 'Panda',
      year: 2015,
    }).expect(200);

    const state = await get(valuePath(draft.saleId)).expect(200);
    expect(state.body.revaluations).toEqual([]);
    // The signed agreement about the first car stays stored.
    const stored = await prisma.vehicleTradeInRevaluation.findMany({
      where: { tenant_id: tenantId, vehicle_sale_id: draft.saleId },
    });
    expect(stored.map((row) => row.status)).toEqual(['APPLIED']);
  });
});
