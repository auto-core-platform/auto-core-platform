import request from 'supertest';
import { vin, type VehicleStockSuite } from './helpers/vehicle-stock-suite.js';
import { useVehiclePayablesSuite } from './helpers/vehicle-payables-suite.js';

const ROLES = ['SALES', 'TECH', 'ACCOUNTING'] as const;

/** AUT-4601: a car with a loan splits the debt between the bank and the seller. */
describe('Vehicle purchase loan (e2e)', () => {
  const { suite: current, bearers, today } = useVehiclePayablesSuite(ROLES);
  let suite: VehicleStockSuite;
  beforeAll(() => {
    suite = current();
  });

  const http = () => suite.app.getHttpServer();
  const owner = () => `Bearer ${suite.authToken}`;
  const loanUrl = (id: string) => `/api/vehicle-purchases/${id}/loan`;
  const payableUrl = (id: string) => `/api/vehicle-purchase-payables/${id}`;

  const saveLoan = (id: string, amount?: number, auth = owner()) =>
    request(http())
      .put(loanUrl(id))
      .set('Authorization', auth)
      .send({ bank: 'Testbank', contract_number: 'K-4601', amount });
  const payBank = (id: string, auth = owner()) =>
    request(http())
      .post(`${payableUrl(id)}/loan/payment`)
      .set('Authorization', auth)
      .send({ paidAt: today });
  const paySeller = (id: string, amount: number) =>
    request(http())
      .post(`${payableUrl(id)}/payments`)
      .set('Authorization', owner())
      .send({ method: 'BANK_TRANSFER', paidAt: today, amount });
  const payable = async (id: string) =>
    (
      await request(http())
        .get(payableUrl(id))
        .set('Authorization', owner())
        .expect(200)
    ).body;
  const buy = async (tag: string, price = 15000) => {
    const { received } = await suite.createAndReceive({
      vin: vin(tag),
      sellerType: 'CUSTOMER',
      price,
    });
    return received.id as string;
  };

  it('splits 15,000 with a 9,000 loan into 6,000 for the seller and 9,000 for the bank', async () => {
    const id = await buy('LOAN01');
    const view = (await saveLoan(id, 9000).expect(200)).body;
    expect(view).toMatchObject({
      state: 'AMOUNT_KNOWN',
      split: {
        bank_amount: '9000.00',
        customer_share: '6000.00',
        customer_owes: '0.00',
      },
    });
    expect(await payable(id)).toMatchObject({
      amount: '15000.00',
      seller_open_amount: '6000.00',
      open_amount: '15000.00',
      open_loan: { amount: '9000.00', customer_share: '6000.00' },
    });
  });

  it('keeps the purchase price when the bank amount changes by 85 and keeps the history', async () => {
    const id = await buy('LOAN02');
    await saveLoan(id, 9000).expect(200);
    const view = (await saveLoan(id, 9085).expect(200)).body;
    expect(view.split).toMatchObject({
      bank_amount: '9085.00',
      customer_share: '5915.00',
    });
    expect(
      view.record.amounts.map((row: { amount: string }) => row.amount).sort(),
    ).toEqual(['9000.00', '9085.00']);
    const purchase = await suite.prisma.vehiclePurchase.findFirstOrThrow({
      where: { id },
    });
    expect(purchase.purchase_price.toFixed(2)).toBe('15000.00');
  });

  it('refuses a payout above the own part and pays the bank with its own entry', async () => {
    const id = await buy('LOAN03');
    await saveLoan(id, 9000).expect(200);
    const over = await paySeller(id, 6000.01).expect(400);
    expect(over.body.code).toBe('VEHICLE_PAYABLE_AMOUNT_EXCEEDS_OPEN');
    await paySeller(id, 6000).expect(201);
    const paid = (await payBank(id).expect(201)).body;
    expect(paid).toMatchObject({ status: 'PAID', open_amount: '0.00' });
    expect(paid.payments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ to_bank: true, amount: '9000.00' }),
      ]),
    );
    const again = await payBank(id).expect(400);
    expect(again.body.code).toBe('VEHICLE_PAYABLE_BANK_ALREADY_PAID');
    const locked = await saveLoan(id, 9100).expect(400);
    expect(locked.body.code).toBe('VEHICLE_LOAN_ALREADY_PAID');

    const papers = await request(http())
      .post(`${loanUrl(id)}/papers`)
      .set('Authorization', owner())
      .send({ receivedOn: today })
      .expect(201);
    expect(papers.body.state).toBe('PAPERS_RECEIVED');
  });

  it('pays no seller while the bank has not named the amount', async () => {
    const id = await buy('LOAN04');
    const view = (await saveLoan(id).expect(200)).body;
    expect(view.state).toBe('LETTER_REQUESTED');
    const refused = await paySeller(id, 1).expect(400);
    expect(refused.body.code).toBe('VEHICLE_PAYABLE_LOAN_AMOUNT_UNKNOWN');
  });

  it('names the bank payment and stops when the purchase is taken back', async () => {
    const id = await buy('LOAN05');
    await saveLoan(id, 9000).expect(200);
    await payBank(id).expect(201);
    const status = await request(http())
      .get(`/api/vehicle-purchases/${id}/reversal`)
      .set('Authorization', owner())
      .expect(200);
    expect(status.body.bankPayment).toEqual({
      bank: 'Testbank',
      amount: '9000.00',
      paidOn: today,
    });
    const refused = await request(http())
      .post(`/api/vehicle-purchases/${id}/reverse`)
      .set('Authorization', owner())
      .send({ reason: 'Rückgabe' })
      .expect(409);
    expect(refused.body.code).toBe('VEHICLE_PURCHASE_REVERSAL_BANK_PAID');
    expect(refused.body.message).toContain('Testbank was paid 9000.00');
    const purchase = await suite.prisma.vehiclePurchase.findFirstOrThrow({
      where: { id },
    });
    expect(purchase.status).toBe('RECEIVED');
  });

  describe('trade-in', () => {
    async function saleWithTradeIn(tag: string, allowance: number) {
      const stock = await suite.createAndReceive({
        vin: vin(`S${tag}`),
        sellerType: 'VENDOR',
        price: 15000,
      });
      const sale = await request(http())
        .post('/api/vehicle-sales')
        .set('Authorization', owner())
        .send({
          vehicle_id: stock.received.vehicle_id,
          customer_id: suite.buyerId,
          sale_price: 20000,
        })
        .expect(201);
      const saleId = sale.body.id as string;
      const tradeIn = await request(http())
        .put(`/api/vehicle-sales/${saleId}/trade-in`)
        .set('Authorization', owner())
        .send({
          vin: vin(`T${tag}`),
          make: 'Skoda',
          model: 'Octavia',
          year: 2016,
          allowance,
        })
        .expect(200);
      return {
        saleId,
        purchaseId: tradeIn.body.trade_in_purchase.id as string,
      };
    }
    const finalize = (saleId: string) =>
      request(http())
        .post(`/api/vehicle-sales/${saleId}/finalize`)
        .set('Authorization', owner());
    const offsets = (invoiceId: string) =>
      suite.prisma.payment.findMany({
        where: { invoice_id: invoiceId, method: 'TRADE_IN_OFFSET' },
        select: { amount: true, status: true },
        orderBy: { createdAt: 'asc' },
      });
    const rows = async (invoiceId: string) =>
      (await offsets(invoiceId)).map((row) => [
        row.amount.toFixed(2),
        row.status,
      ]);

    it('credits only the seller part and recalculates it when the bank amount changes', async () => {
      const { saleId, purchaseId } = await saleWithTradeIn('LOAN6', 15000);
      await saveLoan(purchaseId, 9000).expect(200);
      const done = await finalize(saleId).expect(201);
      const invoiceId = done.body.invoice.id as string;
      expect(await rows(invoiceId)).toEqual([['6000.00', 'SETTLED']]);

      await saveLoan(purchaseId, 9085).expect(200);
      expect(await rows(invoiceId)).toEqual([
        ['6000.00', 'REVERSED'],
        ['5915.00', 'SETTLED'],
      ]);
      const sale = await request(http())
        .get(`/api/vehicle-sales/${saleId}`)
        .set('Authorization', owner())
        .expect(200);
      expect(sale.body.loan_papers_missing).toBe(false);

      // Without the loan the trade-in credits its whole value again.
      await request(http())
        .delete(loanUrl(purchaseId))
        .set('Authorization', owner())
        .expect(200);
      expect(await rows(invoiceId)).toEqual([
        ['6000.00', 'REVERSED'],
        ['5915.00', 'REVERSED'],
        ['15000.00', 'SETTLED'],
      ]);
    });

    it('takes nothing off the new car when the loan is higher than the value', async () => {
      const { saleId, purchaseId } = await saleWithTradeIn('LOAN7', 9000);
      await saveLoan(purchaseId, 11000).expect(200);
      const done = await finalize(saleId).expect(201);
      expect(await rows(done.body.invoice.id)).toEqual([]);
      // The payable appears once the traded-in car is booked in.
      await request(http())
        .post(`/api/vehicle-purchases/${purchaseId}/receive`)
        .set('Authorization', owner())
        .expect(201);
      expect(await payable(purchaseId)).toMatchObject({
        seller_open_amount: '0.00',
        open_amount: '11000.00',
        open_loan: { customer_share: '0.00', customer_owes: '2000.00' },
      });
    });

    it('refuses the invoice while the loan amount of the trade-in is unknown', async () => {
      const { saleId, purchaseId } = await saleWithTradeIn('LOAN8', 9000);
      await saveLoan(purchaseId).expect(200);
      const refused = await finalize(saleId).expect(422);
      expect(refused.body.code).toBe(
        'VEHICLE_SALE_TRADE_IN_LOAN_AMOUNT_UNKNOWN',
      );
    });
  });

  it('warns on the sale of a car until the papers of its loan are here', async () => {
    const id = await buy('LOAN09');
    await saveLoan(id, 9000).expect(200);
    const purchase = await suite.prisma.vehiclePurchase.findFirstOrThrow({
      where: { id },
    });
    const created = await request(http())
      .post('/api/vehicle-sales')
      .set('Authorization', owner())
      .send({
        vehicle_id: purchase.vehicle_id,
        customer_id: suite.buyerId,
        sale_price: 20000,
      })
      .expect(201);
    const read = async () =>
      (
        await request(http())
          .get(`/api/vehicle-sales/${created.body.id}`)
          .set('Authorization', owner())
          .expect(200)
      ).body.loan_papers_missing;
    expect(await read()).toBe(true);
    await payBank(id).expect(201);
    await request(http())
      .post(`${loanUrl(id)}/papers`)
      .set('Authorization', owner())
      .send({ receivedOn: today })
      .expect(201);
    expect(await read()).toBe(false);
  });

  it('keeps the purchase price of a received car from users without the cost permission', async () => {
    const id = await buy('LOAN11');
    const read = async (auth: string) =>
      (
        await request(http())
          .get(loanUrl(id))
          .set('Authorization', auth)
          .expect(200)
      ).body;
    expect(await read(bearers.SALES)).not.toHaveProperty('value');
    expect((await read(bearers.SALES)).split).toBeNull();

    const saved = await saveLoan(id, 9000, bearers.SALES).expect(200);
    const hidden = {
      bank_amount: '9000.00',
      customer_share: null,
      customer_owes: null,
    };
    expect(saved.body.split).toEqual(hidden);
    expect((await read(bearers.SALES)).split).toEqual(hidden);
    expect((await read(owner())).split).toMatchObject({
      customer_share: '6000.00',
    });
  });

  it('gates the loan by role and tenant', async () => {
    const id = await buy('LOAN10');
    await saveLoan(id, 9000, bearers.TECH).expect(403);
    await saveLoan(id, 9000, bearers.ACCOUNTING).expect(403);
    await request(http())
      .get(loanUrl(id))
      .set('Authorization', bearers.TECH)
      .expect(403);
    await saveLoan(id, 9000, bearers.SALES).expect(200);
    await payBank(id, bearers.SALES).expect(403);
    await payBank(id, bearers.TECH).expect(403);
    await request(http())
      .get(loanUrl(id))
      .set('Authorization', `Bearer ${suite.otherAuthToken}`)
      .expect(404);
    await payBank(id, bearers.ACCOUNTING).expect(201);
  });
});
