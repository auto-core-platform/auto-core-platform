import { RksvMode } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import { useVehicleStockSuite, vin } from './helpers/vehicle-stock-suite.js';

/** AUT-4483: a really finalized margin sale can be paid with the receipt of an external register. */
describe('Settlement of margin scheme vehicle sales (e2e)', () => {
  const suite = useVehicleStockSuite();

  beforeAll(async () => {
    await setRksvMode(RksvMode.REQUIRED_EXTERNAL_KASSE);
  });

  async function setRksvMode(rksv_mode: RksvMode) {
    await suite.prisma.legalEntity.updateMany({
      where: { tenant_id: suite.tenantId },
      data: { rksv_mode },
    });
  }

  const send = (method: 'post' | 'put', url: string, body?: object) =>
    request(suite.app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .send(body);

  async function finalizedMarginSale(tag: string, tradeInAllowance?: number) {
    const { received } = await suite.createAndReceive({
      vin: vin(tag),
      sellerType: 'VENDOR',
      price: 10000,
    });
    const sale = await send('post', '/api/vehicle-sales', {
      vehicle_id: received.vehicle_id,
      customer_id: suite.buyerId,
      sale_price: 12000,
    }).expect(201);
    if (tradeInAllowance) {
      await send('put', `/api/vehicle-sales/${sale.body.id}/trade-in`, {
        vin: vin(`${tag}IN`),
        make: 'Skoda',
        model: 'Octavia',
        year: 2016,
        mileage: 98000,
        allowance: tradeInAllowance,
      }).expect(200);
    }
    const finalized = await send(
      'post',
      `/api/vehicle-sales/${sale.body.id}/finalize`,
    ).expect(201);
    expect(finalized.body.invoice.tax_mode).toBe('MARGIN_SCHEME');
    expect(Number(finalized.body.invoice.total_gross)).toBe(12000);
    return finalized.body.invoice.id as string;
  }

  const card = (amount: string) => ({
    idempotencyKey: randomUUID(),
    method: 'CARD',
    amount,
    externalReceiptNumber: `K-${randomUUID().slice(0, 8)}`,
    externalReceiptDate: viennaToday(),
  });

  const settle = (invoiceId: string, body: object) =>
    send('post', `/api/invoices/${invoiceId}/settlement`, body);

  async function outstanding(invoiceId: string) {
    const res = await request(suite.app.getHttpServer())
      .get(`/api/invoices/${invoiceId}/settlement`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .expect(200);
    return res.body.outstanding as string;
  }

  const paymentsOf = (invoiceId: string) =>
    suite.prisma.payment.findMany({
      where: { tenant_id: suite.tenantId, invoice_id: invoiceId },
    });

  it('WHEN a card receipt over 5,000 is recorded for a 12,000 margin sale THEN 7,000 stay open', async () => {
    const invoiceId = await finalizedMarginSale('MS-CARD');

    const res = await settle(invoiceId, card('5000.00')).expect(201);

    expect(res.body.invoiceStatus).toBe('FINALIZED');
    expect(await outstanding(invoiceId)).toBe('7000.00');
    expect(await paymentsOf(invoiceId)).toEqual([
      expect.objectContaining({
        status: 'SETTLED_EXTERNAL',
        method: 'CARD',
        external_receipt_number: res.body.payment.externalReceiptNumber as string,
      }),
    ]);
  });

  it('WHEN the sale had a trade-in THEN the billed 12,000 less the trade-in can be paid', async () => {
    const invoiceId = await finalizedMarginSale('MS-TRADE', 4000);
    expect(await outstanding(invoiceId)).toBe('8000.00');

    await settle(invoiceId, card('5000.00')).expect(201);
    expect(await outstanding(invoiceId)).toBe('3000.00');
    const rest = await settle(invoiceId, card('3000.00')).expect(201);

    expect(rest.body.invoiceStatus).toBe('PAID');
    expect(await outstanding(invoiceId)).toBe('0.00');
  });

  it('WHEN more than the open amount is sent THEN it is refused and nothing is written', async () => {
    const invoiceId = await finalizedMarginSale('MS-OVER');

    const res = await settle(invoiceId, card('12000.01')).expect(422);

    expect(res.body.code).toBe('SETTLEMENT_AMOUNT_EXCEEDS_OUTSTANDING');
    expect(await paymentsOf(invoiceId)).toHaveLength(0);
  });

  it('WHEN the receipt number or date is missing THEN it is refused and nothing is written', async () => {
    const invoiceId = await finalizedMarginSale('MS-NORECEIPT');

    for (const missing of ['externalReceiptNumber', 'externalReceiptDate']) {
      const res = await settle(invoiceId, {
        ...card('5000.00'),
        [missing]: undefined,
      }).expect(422);
      expect(res.body.message).toContain('receipt number and date are required');
    }

    expect(await paymentsOf(invoiceId)).toHaveLength(0);
  });

  it('WHEN ACP signing is required THEN the margin invoice is refused with a clear code', async () => {
    const invoiceId = await finalizedMarginSale('MS-ACP');
    await setRksvMode(RksvMode.REQUIRED_ACP_RKSV);
    try {
      const res = await settle(invoiceId, {
        idempotencyKey: randomUUID(),
        method: 'CARD',
        amount: '5000.00',
      }).expect(422);

      expect(res.body.code).toBe('SETTLEMENT_MARGIN_SCHEME_UNSUPPORTED');
      expect(await paymentsOf(invoiceId)).toHaveLength(0);
    } finally {
      await setRksvMode(RksvMode.REQUIRED_EXTERNAL_KASSE);
    }
  });
});
