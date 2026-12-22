import request from 'supertest';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
} from './helpers/vehicle-stock-suite.js';

/** AUT-2946: sell, credit in full, take the vehicle back, sell it again. */
describe('Vehicle sale reversal after a full credit note (e2e)', () => {
  let suite: Awaited<ReturnType<typeof createVehicleStockSuite>>;

  beforeAll(async () => {
    suite = await createVehicleStockSuite();
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  const http = () => suite.app.getHttpServer();
  const auth = () => `Bearer ${suite.authToken}`;

  async function sellAndFinalize(
    vehicleId: string,
    beforeFinalize?: (saleId: string) => Promise<void>,
  ) {
    const created = await request(http())
      .post('/api/vehicle-sales')
      .set('Authorization', auth())
      .send({
        vehicle_id: vehicleId,
        customer_id: suite.buyerId,
        sale_price: 12000,
      })
      .expect(201);
    await beforeFinalize?.(created.body.id as string);
    const finalized = await request(http())
      .post(`/api/vehicle-sales/${created.body.id}/finalize`)
      .set('Authorization', auth())
      .expect(201);
    return {
      saleId: created.body.id as string,
      invoiceId: finalized.body.invoice.id as string,
    };
  }

  async function fullCredit(invoiceId: string) {
    const committed = await suite.prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
      select: { date: true },
    });
    const credit = await request(http())
      .post(`/api/invoices/${invoiceId}/credit-notes`)
      .set('Authorization', auth())
      .send({
        date: committed.date.toISOString().slice(0, 10),
        reason: 'Rücktritt',
        mode: 'FULL',
      })
      .expect(201);
    await request(http())
      .post(`/api/credit-notes/${credit.body.id}/finalize`)
      .set('Authorization', auth())
      .send({
        expectedVersion: 1,
        idempotencyKey: `aut-2946-${invoiceId}`,
      })
      .expect(201);
  }

  let vehicleId = '';
  let first = { saleId: '', invoiceId: '' };
  const snapshot = async () =>
    (
      await suite.prisma.vehicleSale.findFirstOrThrow({
        where: { id: first.saleId },
      })
    ).cost_basis_snapshot?.toFixed(2);

  it('offers nothing and refuses the take-back before the sale is fully credited', async () => {
    const received = await suite.createAndReceive({
      vin: vin('REV-2946'),
      sellerType: 'VENDOR',
      price: 10000,
    });
    vehicleId = received.received.vehicle_id as string;
    await request(http())
      .post(`/api/vehicle-stock/${vehicleId}/costs`)
      .set('Authorization', auth())
      .send({ category: 'PAINT', amount: 2400, supplier: 'Lackiererei' })
      .expect(201);
    first = await sellAndFinalize(vehicleId);

    const before = await request(http())
      .get(`/api/vehicle-sales/${first.saleId}/reversal`)
      .set('Authorization', auth())
      .expect(200);
    expect(before.body.eligible).toBe(false);
    expect(before.body.blockedCode).toBe(
      'VEHICLE_SALE_REVERSAL_NOT_FULLY_CREDITED',
    );
    expect(before.body).not.toHaveProperty('costBasis');
    await request(http())
      .post(`/api/vehicle-sales/${first.saleId}/reverse`)
      .set('Authorization', auth())
      .expect(409);
  });

  it('takes the vehicle back into stock at the original cost basis after a full credit', async () => {
    await fullCredit(first.invoiceId);
    const offered = await request(http())
      .get(`/api/vehicle-sales/${first.saleId}/reversal`)
      .set('Authorization', auth())
      .expect(200);
    expect(offered.body.eligible).toBe(true);

    const reversed = await request(http())
      .post(`/api/vehicle-sales/${first.saleId}/reverse`)
      .set('Authorization', auth())
      .expect(201);
    expect(reversed.body.status).toBe('REVERSED');

    const vehicle = await suite.prisma.vehicle.findFirstOrThrow({
      where: { id: vehicleId },
    });
    expect(vehicle.inventory_role).toBe('USED');
    expect(vehicle.stock_status).toBe('IN_STOCK');
    expect(vehicle.stock_cost_basis?.toFixed(2)).toBe(await snapshot());
    const reversing = await suite.prisma.vehicleLedgerEntry.findMany({
      where: { vehicle_sale_id: first.saleId, entry_type: 'SALE' },
    });
    expect(reversing.some((row) => row.reversal_of_id !== null)).toBe(true);
  });

  it('shows the cost basis once on the vehicle page, not purchase plus carry-back', async () => {
    const detail = await request(http())
      .get(`/api/vehicle-stock/${vehicleId}`)
      .set('Authorization', auth())
      .expect(200);
    expect(Number(detail.body.cost_basis).toFixed(2)).toBe(await snapshot());
  });

  it('refuses a second take-back and sells the vehicle again at the original cost basis', async () => {
    await request(http())
      .post(`/api/vehicle-sales/${first.saleId}/reverse`)
      .set('Authorization', auth())
      .expect(409);
    const expected = await snapshot();
    const second = await sellAndFinalize(vehicleId, async (saleId) => {
      const draft = await request(http())
        .get(`/api/vehicle-sales/${saleId}`)
        .set('Authorization', auth())
        .expect(200);
      expect(Number(draft.body.cost_basis_preview).toFixed(2)).toBe(expected);
      // AUT-3568: after the take-back only the purchase price lowers the margin VAT.
      expect(Number(draft.body.purchase_price_preview)).toBe(10000);
      expect(Number(draft.body.margin_vat_preview)).toBe(333.33);
    });
    const resold = await suite.prisma.vehicleSale.findFirstOrThrow({
      where: { id: second.saleId },
    });
    expect(resold.status).toBe('INVOICED');
    expect(resold.cost_basis_snapshot?.toFixed(2)).toBe(expected);
    expect(resold.purchase_price_snapshot?.toFixed(2)).toBe('10000.00');
    expect(resold.margin_vat_snapshot?.toFixed(2)).toBe('333.33');

    // After the resale, the vehicle page and both sale pages still show the cost basis once.
    const detail = await request(http())
      .get(`/api/vehicle-stock/${vehicleId}`)
      .set('Authorization', auth())
      .expect(200);
    expect(Number(detail.body.cost_basis).toFixed(2)).toBe(expected);
    for (const id of [second.saleId, first.saleId]) {
      const page = await request(http())
        .get(`/api/vehicle-sales/${id}`)
        .set('Authorization', auth())
        .expect(200);
      expect(Number(page.body.cost_basis_preview).toFixed(2)).toBe(expected);
    }
  });
});
