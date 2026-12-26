import request from 'supertest';
import { viennaIsoDay } from '../src/vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
} from './helpers/vehicle-stock-suite.js';

/** AUT-3569: cost dated on the receipt day (or the day before) belongs to that acquisition. */
describe('Vehicle sale cost basis per acquisition (e2e)', () => {
  let suite: Awaited<ReturnType<typeof createVehicleStockSuite>>;

  beforeAll(async () => {
    suite = await createVehicleStockSuite();
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  const http = () => suite.app.getHttpServer();
  const auth = () => `Bearer ${suite.authToken}`;
  const DAY_MS = 24 * 60 * 60 * 1000;
  /** The calendar day the cost dialog sends: a Vienna day without a time. */
  const viennaDay = (daysAgo: number) =>
    viennaIsoDay(new Date(Date.now() - daysAgo * DAY_MS));

  async function bookCost(vehicleId: string, amount: number, day: string) {
    await request(http())
      .post(`/api/vehicle-stock/${vehicleId}/costs`)
      .set('Authorization', auth())
      .send({ amount, category: 'TRANSPORT', postingDate: day })
      .expect(201);
  }

  async function detailCostBasis(vehicleId: string) {
    const detail = await request(http())
      .get(`/api/vehicle-stock/${vehicleId}`)
      .set('Authorization', auth())
      .expect(200);
    return Number(detail.body.cost_basis);
  }

  async function grossProfitPreview(saleId: string) {
    const sale = await request(http())
      .get(`/api/vehicle-sales/${saleId}`)
      .set('Authorization', auth())
      .expect(200);
    return Number(sale.body.gross_profit_preview);
  }

  async function createSale(vehicleId: string) {
    const created = await request(http())
      .post('/api/vehicle-sales')
      .set('Authorization', auth())
      .send({
        vehicle_id: vehicleId,
        customer_id: suite.buyerId,
        sale_price: 15000,
      })
      .expect(201);
    return created.body.id as string;
  }

  async function preview(saleId: string) {
    const sale = await request(http())
      .get(`/api/vehicle-sales/${saleId}`)
      .set('Authorization', auth())
      .expect(200);
    return {
      basis: Number(sale.body.cost_basis_preview),
      vat: Number(sale.body.margin_vat_preview),
    };
  }

  async function finalize(saleId: string) {
    const finalized = await request(http())
      .post(`/api/vehicle-sales/${saleId}/finalize`)
      .set('Authorization', auth())
      .expect(201);
    const sale = await suite.prisma.vehicleSale.findFirstOrThrow({
      where: { id: saleId, tenant_id: suite.tenantId },
      select: { cost_basis_snapshot: true },
    });
    return {
      invoiceId: finalized.body.invoice.id as string,
      invoiceVat: Number(finalized.body.invoice.total_tax),
      basis: Number(sale.cost_basis_snapshot),
    };
  }

  async function reportRow(saleId: string) {
    // A window around today, so the run may cross midnight.
    const report = await request(http())
      .get('/api/vehicle-stock/reports/margin')
      .query({ from: viennaDay(1), to: viennaDay(-1), limit: 100 })
      .set('Authorization', auth())
      .expect(200);
    return (
      report.body.data as Array<{
        id: string;
        cost_basis_snapshot: string;
        gross_margin_eur: string;
      }>
    ).find((row) => row.id === saleId)!;
  }

  it('shows one cost basis on detail, preview, invoice and report for cost of the receipt day and the day before (Europe/Vienna)', async () => {
    const { received } = await suite.createAndReceive({
      vin: vin('COST-SAME-DAY'),
      sellerType: 'VENDOR',
    });
    const vehicleId = received.vehicle_id as string;
    await bookCost(vehicleId, 2000, viennaDay(0));
    await bookCost(vehicleId, 400, viennaDay(1));
    const saleId = await createSale(vehicleId);

    expect(await detailCostBasis(vehicleId)).toBe(12400);
    // Margin VAT of 15000 - 10000 purchase price at 20 %: the costs do not lower it (AUT-3568).
    expect(await preview(saleId)).toEqual({ basis: 12400, vat: 833.33 });

    const sold = await finalize(saleId);

    expect(sold).toMatchObject({ basis: 12400, invoiceVat: 833.33 });
    expect(await preview(saleId)).toEqual({ basis: 12400, vat: 833.33 });
    const row = await reportRow(saleId);
    expect(Number(row.cost_basis_snapshot)).toBe(12400);
    // Net proceeds 15000 - 833.33, less the cost basis.
    expect(Number(row.gross_margin_eur)).toBe(1766.67);
  });

  it('leaves out the cost of an earlier acquisition of the same car', async () => {
    const carVin = vin('COST-REBUY');
    const first = await suite.createAndReceive({
      vin: carVin,
      sellerType: 'VENDOR',
    });
    const vehicleId = first.received.vehicle_id as string;
    await bookCost(vehicleId, 900, viennaDay(0));
    await finalize(await createSale(vehicleId));

    const second = await suite.createAndReceive({
      vin: carVin,
      sellerType: 'CUSTOMER',
      price: 11000,
      // Bought back from its owner; any other seller needs an overwrite confirmation.
      extra: { customer_id: suite.buyerId },
    });
    expect(second.received.vehicle_id).toBe(vehicleId);
    await bookCost(vehicleId, 250, viennaDay(1));
    const saleId = await createSale(vehicleId);

    expect(await detailCostBasis(vehicleId)).toBe(11250);
    expect((await preview(saleId)).basis).toBe(11250);
    expect((await finalize(saleId)).basis).toBe(11250);
  });

  it('counts only the buy-back on detail, preview, invoice and report (AUT-3580)', async () => {
    const carVin = vin('COST-BUYBACK');
    const first = await suite.createAndReceive({
      vin: carVin,
      sellerType: 'VENDOR',
    });
    const vehicleId = first.received.vehicle_id as string;
    await bookCost(vehicleId, 2400, viennaDay(0));
    await finalize(await createSale(vehicleId));
    await suite.createAndReceive({
      vin: carVin,
      sellerType: 'CUSTOMER',
      price: 12000,
      extra: { customer_id: suite.buyerId },
    });
    const oldCost = await suite.prisma.vehicleLedgerEntry.findFirstOrThrow({
      where: {
        tenant_id: suite.tenantId,
        vehicle_id: vehicleId,
        entry_type: 'ADJUSTMENT',
        cost_category: 'TRANSPORT',
      },
      select: { id: true },
    });
    const refused = await request(http())
      .post(`/api/vehicle-stock/${vehicleId}/costs/${oldCost.id}/reverse`)
      .set('Authorization', auth())
      .expect(422);
    expect(refused.body.code).toBe('VEHICLE_COST_EARLIER_PURCHASE');
    const saleId = await createSale(vehicleId);

    expect(await detailCostBasis(vehicleId)).toBe(12000);
    // Margin VAT of 15000 - 12000 at 20 %.
    expect(await preview(saleId)).toEqual({ basis: 12000, vat: 500 });
    expect(await grossProfitPreview(saleId)).toBe(2500);

    const sold = await finalize(saleId);

    expect(sold).toMatchObject({ basis: 12000, invoiceVat: 500 });
    expect(await preview(saleId)).toEqual({ basis: 12000, vat: 500 });
    expect(await grossProfitPreview(saleId)).toBe(2500);
    const row = await reportRow(saleId);
    expect(Number(row.cost_basis_snapshot)).toBe(12000);
    expect(Number(row.gross_margin_eur)).toBe(2500);
  });

  it('keeps the vehicle and its sale hidden from another tenant', async () => {
    const { received } = await suite.createAndReceive({
      vin: vin('COST-TENANT'),
      sellerType: 'VENDOR',
    });
    const saleId = await createSale(received.vehicle_id as string);
    const other = `Bearer ${suite.otherAuthToken}`;

    await request(http())
      .get(`/api/vehicle-sales/${saleId}`)
      .set('Authorization', other)
      .expect(404);
    await request(http())
      .post(`/api/vehicle-sales/${saleId}/finalize`)
      .set('Authorization', other)
      .expect(404);
  });
});
