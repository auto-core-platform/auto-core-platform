import { TenantMemberRole } from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import { GlobalExceptionFilter } from '../src/common/index.js';
import { viennaIsoDay } from '../src/vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { closeFinancePeriod } from './accounting-export-test-utils.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './helpers/firebase-auth-e2e-mocks.js';
import {
  exportBookingFields,
  ownerApi,
  sellStockVehicle,
} from './helpers/vehicle-sale-export.js';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
  type VehicleStockSuite,
} from './helpers/vehicle-stock-suite.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import { createSiteMemberBearer } from './tenant-test-utils.js';

const STOCK = '3200';
const EXPENSE = '3400';
const FREIGHT = '3800';
const COST_OF_SALE = '5200';
const CREDITOR = '70001';

type Line = {
  description: string;
  quantity?: number;
  unitPrice: number;
  taxRate: number;
  costType?: string;
  vehiclePurchaseId?: string;
};

/** AUT-4881: received cars on a normal supplier bill. */
describe('Cars on a supplier bill (e2e)', () => {
  let suite: VehicleStockSuite;
  const today = viennaIsoDay(new Date());
  const period = () => ({
    legalEntityId: suite.legalEntityId,
    dateFrom: today,
    dateTo: today,
  });

  beforeAll(async () => {
    stubFirebaseAdminAuthForCustomClaimsE2e();
    suite = await createVehicleStockSuite({
      configureApp: (app) => app.useGlobalFilters(new GlobalExceptionFilter()),
    });
    await seedReadySellerAndAccountingProfile(suite.prisma, suite.tenantId, {
      countryIso: 'DE',
      taxRate: '19.00',
      includeVehicleMargin: true,
    });
    await suite.prisma.legalEntity.update({
      where: { id: suite.legalEntityId },
      data: { country_iso: 'DE' },
    });
    const where = { tenant_id: suite.tenantId };
    await suite.prisma.vendor.updateMany({
      where,
      data: { account_number: CREDITOR },
    });
    await suite.prisma.legalEntityAccountingProfile.updateMany({
      where: { ...where, legal_entity_id: suite.legalEntityId },
      data: {
        is_enabled: true,
        serializer_params: {
          marginScheme: { enabled: true, vatAccount: '1776' },
          purchaseExpenseAccount: EXPENSE,
          purchaseCostTypeAccounts: { FREIGHT },
          vehiclePurchaseStockAccount: STOCK,
          vehiclePurchaseSellerAccount: '70000',
          vehicleWorkAccount: '4980',
          vehicleExternalCostAccount: '4960',
          vehicleCostOfSaleAccount: COST_OF_SALE,
        },
      },
    });
  });

  afterAll(async () => {
    const where = { tenant_id: suite.tenantId };
    await suite.prisma.accountingExport.deleteMany({ where });
    await suite.prisma.purchaseInvoice.deleteMany({ where });
    await disposeVehicleStockSuite(suite);
  });

  const api = (method: 'get' | 'post' | 'patch', url: string) =>
    ownerApi(suite, method, url);

  /** A received car with shown VAT; the price is gross. */
  async function receive(tag: string, sellerInvoiceNumber: string) {
    const { received } = await suite.createAndReceive({
      vin: vin(tag),
      sellerType: 'VENDOR',
      price: 29750,
      extra: {
        tax_basis: 'VAT_SHOWN',
        seller_invoice_number: sellerInvoiceNumber,
      },
    });
    return {
      id: received.id as string,
      vehicleId: received.vehicle_id as string,
      number: received.purchase_number as string,
    };
  }

  const carLine = (purchaseId?: string, unitPrice = 25000): Line => ({
    description: 'VW Golf',
    unitPrice,
    taxRate: 19,
    vehiclePurchaseId: purchaseId,
  });

  const draft = (number: string, items: Line[]) =>
    api('post', '/purchase-invoices').send({
      vendorId: suite.vendorId,
      vendorInvoiceNumber: number,
      invoiceDate: today,
      dueDate: today,
      items: items.map((item) => ({ quantity: 1, ...item })),
    });

  const post = (id: string, body: object = {}) =>
    api('patch', `/purchase-invoices/${id}/post`).send(body);

  async function posted(number: string, items: Line[]): Promise<string> {
    const created = await draft(number, items).expect(201);
    await post(created.body.id).expect(200);
    return created.body.id;
  }

  const costBasis = async (vehicleId: string) =>
    Number(
      (await api('get', `/vehicle-stock/${vehicleId}`).expect(200)).body
        .cost_basis,
    );

  const offered = async () =>
    (
      (
        await api(
          'get',
          `/vendors/${suite.vendorId}/vehicle-purchases?legalEntityId=${suite.legalEntityId}`,
        ).expect(200)
      ).body as { id: string }[]
    ).map((row) => row.id);

  it.each([
    ['above', 'SUPB01', 25100, '100.00'],
    ['below', 'SUPB07', 24500, '-500.00'],
  ])('WHEN a bill is %s the purchase price THEN posting asks, books the difference and a cancellation takes it back', async (side, tag, unitPrice, net) => {
    const number = `RE-${side}`;
    const car = await receive(tag, number);
    const created = await draft(number, [carLine(car.id, unitPrice)]).expect(
      201,
    );
    const detail = await api(
      'get',
      `/purchase-invoices/${created.body.id}`,
    ).expect(200);
    expect(detail.body.differences).toEqual([
      expect.objectContaining({
        vehiclePurchaseId: car.id,
        purchaseOrderItemId: null,
        priceExcess: net,
      }),
    ]);
    const unanswered = await post(created.body.id).expect(409);
    expect(unanswered.body.code).toBe(
      'PURCHASE_INVOICE_DIFFERENCE_CHOICE_REQUIRED',
    );
    const before = await costBasis(car.vehicleId);

    await post(created.body.id, {
      differences: [{ vehiclePurchaseId: car.id, priceChoice: 'ACCEPTED' }],
    }).expect(200);

    const change = (await costBasis(car.vehicleId)) - before;
    expect(Math.sign(change)).toBe(Math.sign(Number(net)));
    expect(await offered()).not.toContain(car.id);
    const blocked = await api('post', `/vehicle-purchases/${car.id}/reverse`)
      .send({ reason: 'Falsch erfasst' })
      .expect(409);
    expect(blocked.body.code).toBe('VEHICLE_PURCHASE_REVERSAL_SUPPLIER_BILL');

    await api('patch', `/purchase-invoices/${created.body.id}/cancel`)
      .send({ reason: 'Falscher Preis' })
      .expect(200);

    expect(await costBasis(car.vehicleId)).toBe(before);
    expect(await offered()).toContain(car.id);
    await posted(number, [carLine(car.id)]);
  });

  it('WHEN the car is sold already THEN an accepted difference goes to its sale and a counter-entry takes both back', async () => {
    const car = await receive('SUPB08', 'RE-LATE');
    await sellStockVehicle(suite, car.vehicleId, 35700);
    const created = await draft('RE-LATE', [carLine(car.id, 25100)]).expect(
      201,
    );
    await post(created.body.id, {
      differences: [{ vehiclePurchaseId: car.id, priceChoice: 'ACCEPTED' }],
    }).expect(200);
    const booked = async () => {
      const sums = await suite.prisma.vehicleLedgerEntry.groupBy({
        by: ['entry_type'],
        where: {
          tenant_id: suite.tenantId,
          purchase_invoice_id: created.body.id,
        },
        _sum: { amount: true },
      });
      return Object.fromEntries(
        sums.map((row) => [row.entry_type, Number(row._sum.amount)]),
      );
    };
    expect(await booked()).toEqual({
      PURCHASE_CORRECTION: 119,
      COST_OF_SALE_CORRECTION: 100,
    });

    await api('post', `/purchase-invoices/${created.body.id}/counter-entry`)
      .send({ invoiceDate: today, reason: 'Falscher Preis' })
      .expect(201);

    expect(await booked()).toEqual({
      PURCHASE_CORRECTION: 0,
      COST_OF_SALE_CORRECTION: 0,
    });
    expect(await offered()).toContain(car.id);
  });

  it('shows the price of a car only to roles that may see vehicle costs', async () => {
    const car = await receive('SUPB09', 'RE-PRICE');
    const site = await suite.prisma.site.findFirstOrThrow({
      where: { tenant_id: suite.tenantId },
      select: { id: true },
    });
    const accounting = await createSiteMemberBearer(
      suite.basePrisma,
      suite.app.get(AuthService),
      {
        tenantId: suite.tenantId,
        firebaseUid: 'unused',
        email: 'unused@example.com',
        role: TenantMemberRole.OWNER,
      },
      TenantMemberRole.ACCOUNTING,
      site.id,
    );
    const listed = async (auth?: string) => {
      const url = `/vendors/${suite.vendorId}/vehicle-purchases`;
      const res = await ownerApi(suite, 'get', url, auth).expect(200);
      return (res.body as { id: string }[]).find((row) => row.id === car.id);
    };

    expect(await listed()).toHaveProperty('purchase_price', '29750.00');
    expect(await listed(accounting)).not.toHaveProperty('purchase_price');
    expect(await listed(accounting)).toHaveProperty('id', car.id);
  });

  it('refuses a car twice, a wrong VAT rate and a car of another bill', async () => {
    const car = await receive('SUPB02', 'RE-RULES');
    const twice = await draft('RE-TWICE', [
      carLine(car.id),
      carLine(car.id),
    ]).expect(422);
    expect(twice.body.code).toBe('PURCHASE_INVOICE_VEHICLE_NOT_LINKABLE');

    const wrongVat = await draft('RE-VAT', [
      { ...carLine(car.id, 29750), taxRate: 0 },
    ]).expect(201);
    const refused = await post(wrongVat.body.id).expect(422);
    expect(refused.body.code).toBe('VEHICLE_BILL_VAT_INVALID');

    await posted('RE-RULES', [carLine(car.id)]);
    const again = await draft('RE-OTHER', [carLine(car.id)]).expect(422);
    expect(again.body.code).toBe('PURCHASE_INVOICE_VEHICLE_NOT_LINKABLE');
  });

  it('WHEN supplier and number match but no line names the car THEN the preview blocks the bill until it is linked', async () => {
    const car = await receive('SUPB03', 'RE-BLOCK');
    const billId = await posted('RE-BLOCK', [carLine()]);
    // The preview needs a closed period; the correction needs an open one.
    const blockers = async () => {
      await closeFinancePeriod(suite.basePrisma, suite.tenantId, today);
      const preview = await api('post', '/finance/accounting-exports/preview')
        .send(period())
        .expect(200);
      await seedTenantLockDate(suite.prisma, suite.tenantId, null);
      return (preview.body.blockers as { code: string }[]).filter(
        (row) => row.code === 'VEHICLE_PURCHASE_NOT_LINKED',
      );
    };

    expect(await blockers()).toEqual([
      expect.objectContaining({
        documentId: billId,
        documentNumber: 'RE-BLOCK',
      }),
    ]);

    await api('patch', `/purchase-invoices/${billId}/cancel`)
      .send({ reason: 'Fahrzeugankauf fehlt' })
      .expect(200);
    await posted('RE-BLOCK', [carLine(car.id)]);
    expect(await blockers()).toEqual([]);
  });

  // Closes the period for the export.
  it('WHEN the period is exported THEN every car is in stock once and a sold one leaves the account at 0.00', async () => {
    const sold = await receive('SUPB04', 'RE-SOLD');
    await posted('RE-SOLD', [carLine(sold.id)]);
    await sellStockVehicle(suite, sold.vehicleId, 35700);
    const first = await receive('SUPB05', 'RE-PAIR');
    const second = await receive('SUPB06', 'RE-PAIR-2');
    await posted('RE-PAIR', [
      carLine(first.id),
      carLine(second.id),
      {
        description: 'Transport',
        unitPrice: 300,
        taxRate: 19,
        costType: 'FREIGHT',
      },
    ]);
    await closeFinancePeriod(suite.basePrisma, suite.tenantId, today);

    const lines = await exportBookingFields(suite, period(), 'aut4881-first');

    const of = (number: string) => lines.filter((row) => row[10] === number);
    const gross = (row: string[]) => Number(row[0].replace(',', '.'));
    /** Debit minus credit of the account; the tax key takes the input VAT out of a gross amount. */
    const balance = (rows: string[][], account: string) =>
      rows.reduce((sum, row) => {
        const amount = row[8] ? gross(row) / 1.19 : gross(row);
        const side = row[1] === 'S' ? amount : -amount;
        if (row[6] === account) return sum + side;
        return row[7] === account ? sum - side : sum;
      }, 0);

    const soldRows = [...of('RE-SOLD'), ...of(sold.number)];
    expect(balance(of('RE-SOLD'), STOCK)).toBeCloseTo(25000, 2);
    expect(balance(soldRows, STOCK)).toBeCloseTo(0, 2);
    expect(balance(soldRows, COST_OF_SALE)).toBeCloseTo(25000, 2);
    // The purchase itself is not booked against the supplier a second time.
    expect(
      of(sold.number).filter((row) => [row[6], row[7]].includes(CREDITOR)),
    ).toEqual([]);

    const pair = of('RE-PAIR');
    expect(pair.map((row) => row[7]).sort()).toEqual([STOCK, STOCK, FREIGHT]);
    expect(new Set(pair.map((row) => row[6]))).toEqual(new Set([CREDITOR]));
    expect(pair.reduce((sum, row) => sum + gross(row), 0)).toBeCloseTo(
      59857,
      2,
    );
    expect([...of(first.number), ...of(second.number)]).toEqual([]);

    const again = await exportBookingFields(suite, period(), 'aut4881-again');
    expect(again).toEqual([]);
  });
});
