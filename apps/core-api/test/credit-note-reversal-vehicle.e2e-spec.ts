import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  createVehicleStockSuite,
  creditInvoiceInFull,
  disposeVehicleStockSuite,
  vin,
  type VehicleStockSuite,
} from './helpers/vehicle-stock-suite.js';

/** AUT-2954: a credit note of a vehicle sale can only be reversed while that sale still holds the car. */
describe('Credit note reversal of a vehicle sale (e2e)', () => {
  let suite: VehicleStockSuite;

  beforeAll(async () => {
    suite = await createVehicleStockSuite();
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  const api = () => request(suite.app.getHttpServer());
  const post = (path: string, body: object = {}) =>
    api()
      .post(`/api${path}`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .send(body);
  const get = async (path: string, query: object = {}) =>
    (
      await api()
        .get(`/api${path}`)
        .query(query)
        .set('Authorization', `Bearer ${suite.authToken}`)
        .expect(200)
    ).body;

  async function sellCar(vehicleId: string) {
    const sale = await post('/vehicle-sales', {
      vehicle_id: vehicleId,
      customer_id: suite.buyerId,
      sale_price: 12000,
    }).expect(201);
    const finalized = await post(
      `/vehicle-sales/${sale.body.id}/finalize`,
    ).expect(201);
    return {
      saleId: sale.body.id as string,
      invoiceId: finalized.body.invoice.id as string,
    };
  }

  async function creditedSale(tag: string) {
    const received = await suite.createAndReceive({
      vin: vin(tag),
      sellerType: 'VENDOR',
      price: 10000,
    });
    const vehicleId = received.received.vehicle_id as string;
    const sale = await sellCar(vehicleId);
    await creditInvoiceInFull(suite, sale.invoiceId);
    const credit = await suite.prisma.creditNote.findFirstOrThrow({
      where: { original_invoice_id: sale.invoiceId },
    });
    return { ...sale, vehicleId, credit };
  }

  const reversal = (creditId: string) => `/credit-notes/${creditId}/reversal`;

  it('cancels the minus row of the margin report in the month of the counter document', async () => {
    const { credit } = await creditedSale(`CNR${randomUUID().slice(0, 6)}`);
    await post(reversal(credit.id), {
      expectedVersion: credit.version,
    }).expect(201);
    const { reversal_date } = await suite.prisma.creditNote.findFirstOrThrow({
      where: { id: credit.id },
    });
    const day = reversal_date!.toISOString().slice(0, 10);

    const report = await get('/vehicle-stock/reports/margin', {
      from: day,
      to: day,
    });

    const rows = (
      report.data as Array<{
        credit_note_id: string | null;
        credit_note_reversal: boolean;
        sale_price: string;
      }>
    ).filter((row) => row.credit_note_id === credit.id);
    const counter = rows.find((row) => row.credit_note_reversal)!;
    expect(Number(counter.sale_price)).toBeGreaterThan(0);
  });

  it('is blocked once the car is back in stock, and again after it was resold', async () => {
    const { credit, saleId, vehicleId } = await creditedSale(
      `CNB${randomUUID().slice(0, 6)}`,
    );
    await post(`/vehicle-sales/${saleId}/reverse`).expect(201);

    expect((await get(reversal(credit.id))).blockedCode).toBe(
      'CREDIT_NOTE_REVERSAL_VEHICLE_RETURNED',
    );
    const returned = await post(reversal(credit.id), {
      expectedVersion: credit.version,
    }).expect(409);
    expect(returned.body.message).toContain('taken back into stock');

    await sellCar(vehicleId);

    expect((await get(reversal(credit.id))).blockedCode).toBe(
      'CREDIT_NOTE_REVERSAL_VEHICLE_RESOLD',
    );
    await post(reversal(credit.id), {
      expectedVersion: credit.version,
    }).expect(409);
  });
});
