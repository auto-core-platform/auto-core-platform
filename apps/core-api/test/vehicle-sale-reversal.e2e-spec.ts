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
    const credit = await request(http())
      .post(`/api/invoices/${invoiceId}/credit-notes`)
      .set('Authorization', auth())
      .send({
        date: new Date().toISOString().slice(0, 10),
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

  it('takes the vehicle back at its cost basis and sells it again', async () => {
    const received = await suite.createAndReceive({
      vin: vin('REV-2946'),
      sellerType: 'VENDOR',
      price: 10000,
    });
    const vehicleId = received.received.vehicle_id as string;
    const first = await sellAndFinalize(vehicleId);

    // Not credited yet: the offer is blocked and the reversal is refused.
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

    const sale = await suite.prisma.vehicleSale.findFirstOrThrow({
      where: { id: first.saleId },
    });
    expect(sale.status).toBe('REVERSED');
    const vehicle = await suite.prisma.vehicle.findFirstOrThrow({
      where: { id: vehicleId },
    });
    expect(vehicle.inventory_role).toBe('USED');
    expect(vehicle.stock_status).toBe('IN_STOCK');
    expect(vehicle.stock_cost_basis?.toFixed(2)).toBe(
      sale.cost_basis_snapshot?.toFixed(2),
    );
    // The vehicle page counts the cost basis once, not purchase plus carry-back.
    const detail = await request(http())
      .get(`/api/vehicle-stock/${vehicleId}`)
      .set('Authorization', auth())
      .expect(200);
    expect(Number(detail.body.cost_basis).toFixed(2)).toBe(
      sale.cost_basis_snapshot?.toFixed(2),
    );
    const reversing = await suite.prisma.vehicleLedgerEntry.findMany({
      where: { vehicle_sale_id: first.saleId, entry_type: 'SALE' },
    });
    expect(reversing.some((row) => row.reversal_of_id !== null)).toBe(true);

    // A second take-back is refused, and the vehicle can be sold and invoiced again.
    await request(http())
      .post(`/api/vehicle-sales/${first.saleId}/reverse`)
      .set('Authorization', auth())
      .expect(409);
    const second = await sellAndFinalize(vehicleId, async (saleId) => {
      const draft = await request(http())
        .get(`/api/vehicle-sales/${saleId}`)
        .set('Authorization', auth())
        .expect(200);
      expect(Number(draft.body.cost_basis_preview).toFixed(2)).toBe(
        sale.cost_basis_snapshot?.toFixed(2),
      );
    });
    const resold = await suite.prisma.vehicleSale.findFirstOrThrow({
      where: { id: second.saleId },
    });
    expect(resold.status).toBe('INVOICED');
    expect(resold.cost_basis_snapshot?.toFixed(2)).toBe(
      sale.cost_basis_snapshot?.toFixed(2),
    );
  });
});
