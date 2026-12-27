import { GlobalExceptionFilter } from '../src/common/index.js';
import { viennaIsoDay } from '../src/vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';
import {
  createVehicleStockSuite,
  creditInvoiceInFull,
  disposeVehicleStockSuite,
  vin,
  type VehicleStockSuite,
} from './helpers/vehicle-stock-suite.js';
import { ownerApi, sellStockVehicle } from './helpers/vehicle-sale-export.js';

/** AUT-3589: cost and supplier credits booked after the sale count against that sale. */
describe('Vehicle cost after the sale and supplier credits (e2e)', () => {
  let suite: VehicleStockSuite;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const viennaDay = (daysAgo: number) =>
    viennaIsoDay(new Date(Date.now() - daysAgo * DAY_MS));

  beforeAll(async () => {
    suite = await createVehicleStockSuite({
      configureApp: (app) => app.useGlobalFilters(new GlobalExceptionFilter()),
    });
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  const api = (method: 'get' | 'post', url: string, auth?: string) =>
    ownerApi(suite, method, url, auth);

  async function received(tag: string) {
    const { received: purchase } = await suite.createAndReceive({
      vin: vin(tag),
      sellerType: 'VENDOR',
      price: 10000,
    });
    return purchase.vehicle_id as string;
  }

  async function sold(tag: string) {
    const vehicleId = await received(tag);
    return {
      vehicleId,
      ...(await sellStockVehicle(suite, vehicleId, 15000)),
    };
  }

  const book = (vehicleId: string, body: Record<string, unknown>) =>
    api('post', `/vehicle-stock/${vehicleId}/costs`).send({
      category: 'PAINT',
      ...body,
    });

  const report = async () =>
    (
      await api('get', '/vehicle-stock/reports/margin')
        // A window around today, so the run may cross midnight.
        .query({ from: viennaDay(1), to: viennaDay(-1), limit: 100 })
        .expect(200)
    ).body as {
      totals: { gross_margin_total: string };
      data: Array<{
        id: string;
        late_cost?: boolean;
        invoice_id: string;
        cost_basis_snapshot: string;
        gross_margin_eur: string;
      }>;
    };

  const margin = async () => Number((await report()).totals.gross_margin_total);

  const invoiceFacts = (id: string) =>
    suite.prisma.invoice.findFirstOrThrow({
      where: { id, tenant_id: suite.tenantId },
      select: {
        total_net: true,
        total_tax: true,
        total_gross: true,
        updatedAt: true,
      },
    });

  const ledger = async (vehicleId: string) =>
    (
      await suite.prisma.vehicleLedgerEntry.findMany({
        where: { tenant_id: suite.tenantId, vehicle_id: vehicleId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      })
    ).map((entry) => [entry.entry_type, entry.amount.toFixed(2)]);

  it('WHEN a paint invoice arrives after the sale THEN the gross margin drops and invoice and VAT stay', async () => {
    const car = await sold('LATE01');
    const invoice = await invoiceFacts(car.invoiceId);
    const before = await margin();

    await book(car.vehicleId, { amount: 250 }).expect(201);

    expect(before - (await margin())).toBeCloseTo(250, 2);
    expect(await invoiceFacts(car.invoiceId)).toEqual(invoice);
    const late = (await report()).data.filter(
      (row) => row.late_cost && row.invoice_id === car.invoiceId,
    );
    expect(late).toHaveLength(1);
    expect(Number(late[0].gross_margin_eur)).toBe(-250);
    expect((await ledger(car.vehicleId)).slice(-2)).toEqual(
      expect.arrayContaining([
        ['ADJUSTMENT', '250.00'],
        ['COST_OF_SALE_CORRECTION', '250.00'],
      ]),
    );
  });

  it('WHEN a supplier credit of 200 is booked THEN the cost basis drops, in stock and after the sale', async () => {
    const vehicleId = await received('CREDIT01');
    await book(vehicleId, { amount: 500 }).expect(201);
    await book(vehicleId, { amount: 200, kind: 'CREDIT' }).expect(201);
    const stock = await api('get', `/vehicle-stock/${vehicleId}`).expect(200);
    expect(Number(stock.body.cost_basis)).toBe(10300);

    await sellStockVehicle(suite, vehicleId, 15000);
    const before = await margin();
    await book(vehicleId, { amount: 200, kind: 'CREDIT' }).expect(201);

    expect((await margin()) - before).toBeCloseTo(200, 2);
  });

  it('WHEN the posting date lies in a locked period THEN the late cost is refused and nothing is booked', async () => {
    const car = await sold('LATE02');
    const rows = await ledger(car.vehicleId);
    await seedTenantLockDate(
      suite.prisma,
      suite.tenantId,
      new Date(`${viennaDay(30)}T00:00:00.000Z`),
    );

    try {
      const refused = await book(car.vehicleId, {
        amount: 250,
        postingDate: viennaDay(40),
      });
      expect(refused.status).toBe(422);
      expect(refused.body.code).toBe('FISCAL_PERIOD_LOCKED');
      expect(await ledger(car.vehicleId)).toEqual(rows);
    } finally {
      await seedTenantLockDate(suite.prisma, suite.tenantId, null);
    }
  });

  it('WHEN another tenant books on the sold car THEN it is not found', async () => {
    const car = await sold('LATE03');
    const rows = await ledger(car.vehicleId);

    await api(
      'post',
      `/vehicle-stock/${car.vehicleId}/costs`,
      `Bearer ${suite.otherAuthToken}`,
    )
      .send({ amount: 250, category: 'PAINT' })
      .expect(404);

    expect(await ledger(car.vehicleId)).toEqual(rows);
  });

  it('WHEN a sale with a late cost is taken back THEN the car returns with that cost and the margin nets to zero', async () => {
    const before = await margin();
    const car = await sold('LATE04');
    await book(car.vehicleId, { amount: 250 }).expect(201);

    await creditInvoiceInFull(suite, car.invoiceId);
    await api('post', `/vehicle-sales/${car.saleId}/reverse`)
      .send({})
      .expect(201);

    const stock = await api('get', `/vehicle-stock/${car.vehicleId}`).expect(
      200,
    );
    expect(Number(stock.body.cost_basis)).toBe(10250);
    // The late cost returns as cost: it never becomes purchase price (margin VAT).
    expect((await ledger(car.vehicleId)).slice(-2)).toEqual(
      expect.arrayContaining([
        ['PURCHASE', '10000.00'],
        ['ADJUSTMENT', '250.00'],
      ]),
    );
    expect(await margin()).toBeCloseTo(before, 2);
    const resale = await sellStockVehicle(suite, car.vehicleId, 15000);
    const resold = await suite.prisma.vehicleSale.findFirstOrThrow({
      where: { id: resale.saleId, tenant_id: suite.tenantId },
    });
    expect(resold.purchase_price_snapshot?.toFixed(2)).toBe('10000.00');
    expect(resold.cost_basis_snapshot?.toFixed(2)).toBe('10250.00');
  });
});
