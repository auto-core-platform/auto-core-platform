import request from 'supertest';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
} from './helpers/vehicle-stock-suite.js';

/** AUT-3607: a credit note counts in its own month as a minus row; the month of the sale never changes. */
describe('Margin report: credit note of a later month (e2e)', () => {
  let suite: Awaited<ReturnType<typeof createVehicleStockSuite>>;
  let invoiceId = '';
  let saleId = '';
  let creditId = '';
  let saleDay = '';
  let creditDay = '';
  let saleMonthBefore: unknown;

  const http = () => suite.app.getHttpServer();
  const auth = () => `Bearer ${suite.authToken}`;

  const month = (day: string) => {
    const [year, index] = day.split('-').map(Number);
    const last = new Date(Date.UTC(year, index, 0)).getUTCDate();
    const prefix = day.slice(0, 7);
    return { from: `${prefix}-01`, to: `${prefix}-${last}` };
  };
  const margin = async (period: { from: string; to: string }) =>
    (
      await request(http())
        .get('/api/vehicle-stock/reports/margin')
        .query(period)
        .set('Authorization', auth())
        .expect(200)
    ).body;

  beforeAll(async () => {
    suite = await createVehicleStockSuite();
    const received = await suite.createAndReceive({
      vin: vin('CNM-3607'),
      sellerType: 'VENDOR',
      price: 10000,
    });
    const sale = await request(http())
      .post('/api/vehicle-sales')
      .set('Authorization', auth())
      .send({
        vehicle_id: received.received.vehicle_id,
        customer_id: suite.buyerId,
        sale_price: 12000,
      })
      .expect(201);
    saleId = sale.body.id as string;
    const finalized = await request(http())
      .post(`/api/vehicle-sales/${saleId}/finalize`)
      .set('Authorization', auth())
      .expect(201);
    invoiceId = finalized.body.invoice.id as string;

    const { date } = await suite.prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
      select: { date: true },
    });
    creditDay = date.toISOString().slice(0, 10);
    // 40 days earlier is always a different calendar month.
    const earlier = new Date(date.getTime() - 40 * 24 * 60 * 60 * 1000);
    saleDay = earlier.toISOString().slice(0, 10);
    await suite.prisma.invoice.update({
      where: { id: invoiceId },
      data: { date: earlier },
    });
    saleMonthBefore = await margin(month(saleDay));
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  it('keeps the month of the sale unchanged after a full credit of a later month', async () => {
    const credit = await request(http())
      .post(`/api/invoices/${invoiceId}/credit-notes`)
      .set('Authorization', auth())
      .send({ date: creditDay, reason: 'Rücktritt', mode: 'FULL' })
      .expect(201);
    creditId = credit.body.id as string;
    await request(http())
      .post(`/api/credit-notes/${creditId}/finalize`)
      .set('Authorization', auth())
      .send({ expectedVersion: 1, idempotencyKey: `aut-3607-${invoiceId}` })
      .expect(201);

    const report = await margin(month(saleDay));
    expect(report).toEqual(saleMonthBefore);
    expect(report.totals.count).toBe(1);
    expect(report.data).toHaveLength(1);
  });

  it('shows the minus row in the month of the credit note', async () => {
    const sold = (saleMonthBefore as Awaited<ReturnType<typeof margin>>).totals;
    const report = await margin(month(creditDay));

    expect(report.data).toEqual([
      expect.objectContaining({
        id: saleId,
        credit_note_id: creditId,
        credit_note_number: expect.any(String),
        invoice_id: invoiceId,
        sale_price: `-${sold.sale_price_total}`,
        gross_margin_eur: `-${sold.gross_margin_total}`,
      }),
    ]);
    expect(report.totals).toMatchObject({
      count: -1,
      sale_price_total: `-${sold.sale_price_total}`,
      gross_margin_total: `-${sold.gross_margin_total}`,
    });
    expect(report.totals.by_seller[0]).toMatchObject({
      count: -1,
      sale_price_total: `-${sold.sale_price_total}`,
    });
  });

  it('adds up to zero over both months, row by row across pages', async () => {
    const both = { from: month(saleDay).from, to: month(creditDay).to };
    const report = await margin(both);

    expect(report.totals).toMatchObject({
      count: 0,
      sale_price_total: '0.00',
      gross_margin_total: '0.00',
      cost_basis_total: '0.00',
      sale_price_average: null,
    });
    expect(report.meta.total).toBe(2);
    const first = await margin({ ...both, limit: 1, page: 1 } as typeof both);
    const second = await margin({ ...both, limit: 1, page: 2 } as typeof both);
    expect(first.data[0].credit_note_id).toBe(creditId);
    expect(second.data[0].credit_note_id).toBeNull();
  });

  it('keeps the sale in its month once the vehicle was taken back into stock', async () => {
    await request(http())
      .post(`/api/vehicle-sales/${saleId}/reverse`)
      .set('Authorization', auth())
      .expect(201);

    expect(await margin(month(saleDay))).toEqual(saleMonthBefore);
  });
});
