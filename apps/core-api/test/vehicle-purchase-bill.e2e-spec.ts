import { GlobalExceptionFilter } from '../src/common/index.js';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { viennaIsoDay } from '../src/vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { closeFinancePeriod } from './accounting-export-test-utils.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './helpers/firebase-auth-e2e-mocks.js';
import {
  createSiteRoleBearers,
  createVehicleStockSuite,
  creditInvoiceInFull,
  disposeVehicleStockSuite,
  vin,
  type VehicleStockSuite,
} from './helpers/vehicle-stock-suite.js';
import {
  exportBookingFields,
  ownerApi,
  sellStockVehicle,
} from './helpers/vehicle-sale-export.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import { createInMemoryPdfArchive } from './support/in-memory-pdf-archive.js';

const ROLES = ['SALES', 'TECH', 'ACCOUNTING'] as const;
const STOCK = '3200';
const COST_OF_SALE = '5200';
const PDF = Buffer.from('%PDF-1.7 supplier bill');

/** AUT-4605: the supplier bill of a received car differs from the price it was received at. */
describe('Vehicle purchase bills (e2e)', () => {
  let suite: VehicleStockSuite;
  const bearers = {} as Record<(typeof ROLES)[number], string>;
  // Same clock as the API: the bill day is never in the future.
  const today = viennaIsoDay(new Date());
  const yesterday = new Date(Date.parse(`${today}T00:00:00.000Z`) - 86_400_000)
    .toISOString()
    .slice(0, 10);

  const archive = createInMemoryPdfArchive();
  const configuredBucket = process.env.INVOICE_PDF_BUCKET;

  beforeAll(async () => {
    // The bill PDF is recorded in the shared PDF bucket; CI configures none.
    process.env.INVOICE_PDF_BUCKET = 'e2e-pdf-archive';
    stubFirebaseAdminAuthForCustomClaimsE2e();
    suite = await createVehicleStockSuite({
      configureApp: (app) => app.useGlobalFilters(new GlobalExceptionFilter()),
    });
    const storage = suite.app.get(PdfStorage, { strict: false });
    Object.assign(storage, {
      publishImmutableObject: archive.publishImmutableObject,
      getPdfStream: archive.getPdfStream,
    });
    // The accounting export of this slice books German companies only.
    await seedReadySellerAndAccountingProfile(suite.prisma, suite.tenantId, {
      countryIso: 'DE',
      taxRate: '19.00',
      includeVehicleMargin: true,
    });
    await suite.prisma.legalEntity.update({
      where: { id: suite.legalEntityId },
      data: { country_iso: 'DE' },
    });
    Object.assign(bearers, await createSiteRoleBearers(suite, ROLES));
  });

  afterAll(async () => {
    const where = { tenant_id: suite.tenantId };
    await suite.prisma.accountingExport.deleteMany({ where });
    await suite.prisma.vehiclePurchaseBill.deleteMany({ where });
    await suite.prisma.vehiclePurchasePayment.deleteMany({ where });
    await disposeVehicleStockSuite(suite);
    if (configuredBucket === undefined) delete process.env.INVOICE_PDF_BUCKET;
    else process.env.INVOICE_PDF_BUCKET = configuredBucket;
  });

  const api = (method: 'get' | 'post', url: string, auth?: string) =>
    ownerApi(suite, method, url, auth);

  async function receive(
    tag: string,
    extra: Record<string, unknown> = {},
    sellerType: 'VENDOR' | 'CUSTOMER' = 'VENDOR',
  ) {
    const { received } = await suite.createAndReceive({
      vin: vin(tag),
      sellerType,
      price: 20000,
      extra,
    });
    return {
      id: received.id as string,
      vehicleId: received.vehicle_id as string,
    };
  }

  const sell = (vehicleId: string) => sellStockVehicle(suite, vehicleId, 25000);

  const enter = (
    purchaseId: string,
    fields: Partial<Record<string, string>> = {},
    auth = `Bearer ${suite.authToken}`,
    file: Buffer = PDF,
  ) =>
    api('post', `/vehicle-purchase-bills/${purchaseId}`, auth)
      .field({
        invoiceNumber: `RE-${purchaseId.slice(-8)}`,
        invoiceDate: today,
        net: '20230.00',
        vat: '0',
        decision: 'ACCEPTED',
        ...fields,
      })
      .attach('file', file, 'rechnung.pdf');

  const ledger = async (vehicleId: string) =>
    (
      await suite.prisma.vehicleLedgerEntry.findMany({
        where: { tenant_id: suite.tenantId, vehicle_id: vehicleId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      })
    ).map((entry) => [entry.entry_type, entry.amount.toFixed(2)]);

  const margin = async () =>
    (
      await api('get', '/vehicle-stock/reports/margin')
        .query({ from: today, to: today })
        .expect(200)
    ).body;

  const invoiceFacts = (id: string) =>
    suite.prisma.invoice.findFirstOrThrow({
      where: { id },
      select: {
        total_net: true,
        total_tax: true,
        total_gross: true,
        tax_mode: true,
        updatedAt: true,
      },
    });

  const missingIds = async () =>
    (
      (await api('get', '/vehicle-purchase-bills/missing').expect(200)).body
        .data as { id: string }[]
    ).map((row) => row.id);

  it('lists no car before one is received', async () => {
    expect(await missingIds()).toEqual([]);
  });

  it('WHEN the bill of a stock car is 230.00 higher THEN cost and debt are 20,230.00 with two ledger entries', async () => {
    const car = await receive('BILL01');
    const listed = (
      await api('get', '/vehicle-purchase-bills/missing').expect(200)
    ).body;
    expect(listed.data).toEqual([
      expect.objectContaining({ id: car.id, amount: '20000.00', age_days: 0 }),
    ]);

    const res = await enter(car.id).expect(201);

    expect(res.body).toMatchObject({
      amount: '20230.00',
      open_amount: '20230.00',
      can_enter_bill: false,
      bill: {
        gross: '20230.00',
        difference: '230.00',
        decision: 'ACCEPTED',
        booking_date: today,
        tax_check_required: false,
      },
    });
    expect(await ledger(car.vehicleId)).toEqual([
      ['PURCHASE', '20000.00'],
      ['PURCHASE_CORRECTION', '230.00'],
    ]);
    const stock = await api('get', `/vehicle-stock/${car.vehicleId}`).expect(
      200,
    );
    expect(Number(stock.body.cost_basis)).toBe(20230);
    expect(await missingIds()).not.toContain(car.id);
    const document = await api(
      'get',
      `/vehicle-purchase-bills/${car.id}/document`,
    ).expect(200);
    expect(document.headers['content-type']).toContain('application/pdf');

    const twice = await enter(car.id).expect(409);
    expect(twice.body.code).toBe('VEHICLE_BILL_EXISTS');
  });

  it('WHEN the bill equals the price THEN it is confirmed without a ledger entry', async () => {
    const car = await receive('BILL02');
    const res = await enter(car.id, { net: '20000.00' }).expect(201);
    expect(res.body.bill).toMatchObject({
      difference: '0.00',
      booking_date: null,
    });
    expect(await ledger(car.vehicleId)).toEqual([['PURCHASE', '20000.00']]);
  });

  it('WHEN the difference is complained about THEN price and debt stay', async () => {
    const car = await receive('BILL03');
    const res = await enter(car.id, { decision: 'COMPLAINT' }).expect(201);
    expect(res.body).toMatchObject({
      amount: '20000.00',
      open_amount: '20000.00',
      bill: { difference: '230.00', decision: 'COMPLAINT' },
    });
    expect(await ledger(car.vehicleId)).toEqual([['PURCHASE', '20000.00']]);
  });

  it('WHEN a car is already sold with standard VAT THEN the margin is 230.00 lower and the invoice unchanged', async () => {
    const car = await receive('BILL04', {
      tax_basis: 'EU_TAX_FREE',
      seller_invoice_number: 'IT-BILL04',
    });
    const sale = await sell(car.vehicleId);
    const before = await margin();
    const invoiceBefore = await invoiceFacts(sale.invoiceId);

    const res = await enter(car.id).expect(201);

    expect(res.body.bill.tax_check_required).toBe(false);
    const after = await margin();
    expect(
      Number(before.totals.gross_margin_total) -
        Number(after.totals.gross_margin_total),
    ).toBeCloseTo(230, 2);
    expect(after.totals.count).toBe(before.totals.count);
    expect(await invoiceFacts(sale.invoiceId)).toEqual(invoiceBefore);
  });

  it('WHEN a margin-scheme car is already sold THEN its tax stays and accounting is told to check it', async () => {
    const car = await receive('BILL05');
    const sale = await sell(car.vehicleId);
    const invoiceBefore = await invoiceFacts(sale.invoiceId);
    expect(invoiceBefore.tax_mode).toBe('MARGIN_SCHEME');

    const res = await enter(car.id).expect(201);

    expect(res.body.bill).toMatchObject({ tax_check_required: true });
    expect(await invoiceFacts(sale.invoiceId)).toEqual(invoiceBefore);
  });

  it('WHEN a sale with a later bill is taken back THEN the car returns at the billed cost', async () => {
    const car = await receive('BILL06', {
      tax_basis: 'EU_TAX_FREE',
      seller_invoice_number: 'IT-BILL06',
    });
    const sale = await sell(car.vehicleId);
    await enter(car.id).expect(201);
    await creditInvoiceInFull(suite, sale.invoiceId);
    await api('post', `/vehicle-sales/${sale.saleId}/reverse`)
      .send({})
      .expect(201);

    const stock = await api('get', `/vehicle-stock/${car.vehicleId}`).expect(
      200,
    );
    expect(Number(stock.body.cost_basis)).toBe(20230);
  });

  it('refuses a private seller, a file that is no PDF and a bill from the future', async () => {
    const own = await receive('BILL07', {}, 'CUSTOMER');
    const privately = await enter(own.id).expect(409);
    expect(privately.body.code).toBe('VEHICLE_BILL_NOT_ELIGIBLE');

    const car = await receive('BILL08');
    const image = await enter(
      car.id,
      {},
      undefined,
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]),
    ).expect(422);
    expect(image.body.code).toBe('VEHICLE_BILL_DOCUMENT_NOT_PDF');
    const future = new Date(Date.parse(`${today}T00:00:00.000Z`) + 86_400_000)
      .toISOString()
      .slice(0, 10);
    const early = await enter(car.id, { invoiceDate: future }).expect(422);
    expect(early.body.code).toBe('VEHICLE_BILL_DATE_INVALID');
    expect(await missingIds()).toContain(car.id);
    expect(await missingIds()).not.toContain(own.id);
  });

  it('lets accounting enter bills; sales and workshop cannot, another company sees nothing', async () => {
    const car = await receive('BILL09');
    await enter(car.id, {}, bearers.SALES).expect(403);
    await enter(car.id, {}, bearers.TECH).expect(403);
    await api('get', '/vehicle-purchase-bills/missing', bearers.TECH).expect(
      403,
    );
    await api('get', '/vehicle-purchase-bills/missing', bearers.SALES).expect(
      200,
    );
    await enter(car.id, {}, `Bearer ${suite.otherAuthToken}`).expect(404);
    // Accounting sees no stock cost, but the price it compares the bill with.
    const open = await api(
      'get',
      `/vehicle-purchase-payables/${car.id}`,
      bearers.ACCOUNTING,
    ).expect(200);
    expect(open.body).toMatchObject({
      amount: '20000.00',
      can_enter_bill: true,
    });
    const entered = await enter(car.id, {}, bearers.ACCOUNTING).expect(201);
    expect(entered.body.bill).toMatchObject({ difference: '230.00' });
    const document = `/vehicle-purchase-bills/${car.id}/document`;
    await api('get', document, bearers.TECH).expect(403);
    await api('get', document, bearers.ACCOUNTING).expect(200);
    await api(
      'get',
      `/vehicle-purchase-bills/${car.id}/document`,
      `Bearer ${suite.otherAuthToken}`,
    ).expect(404);
  });

  it('WHEN the bill lies in a locked month THEN it is booked on the first open day', async () => {
    const car = await receive('BILL10');
    await seedTenantLockDate(
      suite.prisma,
      suite.tenantId,
      new Date(`${yesterday}T00:00:00.000Z`),
    );
    try {
      const res = await enter(car.id, { invoiceDate: yesterday }).expect(201);
      expect(res.body.bill).toMatchObject({
        invoice_date: yesterday,
        booking_date: today,
      });
    } finally {
      await seedTenantLockDate(suite.prisma, suite.tenantId, null);
    }
  });

  // Closes the period for the export.
  it('WHEN the period is exported THEN each difference is in it once', async () => {
    await suite.prisma.vendor.updateMany({
      where: { tenant_id: suite.tenantId },
      data: { account_number: '70001' },
    });
    await suite.prisma.legalEntityAccountingProfile.updateMany({
      where: {
        tenant_id: suite.tenantId,
        legal_entity_id: suite.legalEntityId,
      },
      data: {
        is_enabled: true,
        serializer_params: {
          marginScheme: { enabled: true, vatAccount: '1776' },
          vehiclePurchaseStockAccount: STOCK,
          vehiclePurchaseSellerAccount: '70000',
          vehicleWorkAccount: '4980',
          vehicleExternalCostAccount: '4960',
          vehicleCostOfSaleAccount: COST_OF_SALE,
        },
      },
    });
    const cars = await suite.prisma.vehiclePurchase.findMany({
      where: {
        tenant_id: suite.tenantId,
        vin: { in: [vin('BILL01'), vin('BILL04')] },
      },
      orderBy: { vin: 'asc' },
      select: { purchase_number: true },
    });
    const [inStock, sold] = cars.map((car) => car.purchase_number);
    await closeFinancePeriod(suite.basePrisma, suite.tenantId, today);
    const period = {
      legalEntityId: suite.legalEntityId,
      dateFrom: today,
      dateTo: today,
    };
    const run = (key: string) => exportBookingFields(suite, period, key);
    /** Debit minus credit of `account` over the lines of one purchase. */
    const balance = (lines: string[][], account: string, number: string) =>
      lines
        .filter((fields) => fields[10] === number)
        .reduce((sum, fields) => {
          const amount = Number(fields[0].replace(',', '.'));
          const side = fields[1] === 'S' ? amount : -amount;
          if (fields[6] === account) return sum + side;
          return fields[7] === account ? sum - side : sum;
        }, 0);
    const differences = (lines: string[][], number: string) =>
      lines.filter(
        (fields) =>
          fields[10] === number && Number(fields[0].replace(',', '.')) === 230,
      );

    const lines = await run('aut4605-first');

    expect(balance(lines, STOCK, inStock)).toBe(20230);
    expect(balance(lines, STOCK, sold)).toBe(0);
    expect(balance(lines, COST_OF_SALE, sold)).toBe(20230);
    expect(differences(lines, inStock)).toHaveLength(1);

    const again = await run('aut4605-second');
    expect(
      again.filter((fields) => fields[10] === inStock || fields[10] === sold),
    ).toEqual([]);
  });

  // After the export, so its purchase with shown VAT stays out of that run.
  it('WHEN the VAT contradicts the tax of the purchase THEN the bill is refused', async () => {
    await seedTenantLockDate(suite.prisma, suite.tenantId, null);
    const margin = await receive('BILL11');
    const shownOnMargin = await enter(margin.id, {
      net: '16806.72',
      vat: '3193.28',
    }).expect(422);
    expect(shownOnMargin.body.code).toBe('VEHICLE_BILL_VAT_INVALID');

    const car = await receive('BILL12', {
      tax_basis: 'VAT_SHOWN',
      seller_invoice_number: 'IT-BILL12',
    });
    const open = await api(
      'get',
      `/vehicle-purchase-payables/${car.id}`,
    ).expect(200);
    expect(open.body.included_vat).toBe('3193.28');
    const withoutVat = await enter(car.id, { net: '20000.00' }).expect(422);
    expect(withoutVat.body.code).toBe('VEHICLE_BILL_VAT_INVALID');
    const res = await enter(car.id, {
      net: '16806.72',
      vat: '3193.28',
    }).expect(201);
    expect(res.body.bill).toMatchObject({ difference: '0.00' });
  });
});
