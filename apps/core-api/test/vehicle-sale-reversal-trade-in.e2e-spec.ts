import request from 'supertest';
import { sendWhileIssueHoldsSite } from './helpers/lock-order.js';
import {
  creditInvoiceInFull,
  useVehicleStockSuite,
  vin,
} from './helpers/vehicle-stock-suite.js';

/** AUT-4418: take back a sale that had a trade-in, keeping or returning the traded-in car. */
describe('Vehicle sale take-back with a trade-in (e2e)', () => {
  const suite = useVehicleStockSuite();

  const http = () => suite.app.getHttpServer();
  const auth = () => `Bearer ${suite.authToken}`;

  /** Sells a stock car for 12000 with a 5000 trade-in, optionally books the trade-in in, credits in full. */
  async function soldAndCredited(
    tag: string,
    receiveTradeIn: boolean,
    actualValue?: number,
  ) {
    const stock = await suite.createAndReceive({
      vin: vin(`S${tag}`),
      sellerType: 'VENDOR',
      price: 10000,
    });
    const vehicleId = stock.received.vehicle_id as string;
    const sale = await request(http())
      .post('/api/vehicle-sales')
      .set('Authorization', auth())
      .send({
        vehicle_id: vehicleId,
        customer_id: suite.buyerId,
        sale_price: 12000,
      })
      .expect(201);
    const saleId = sale.body.id as string;
    const tradeIn = await request(http())
      .put(`/api/vehicle-sales/${saleId}/trade-in`)
      .set('Authorization', auth())
      .send({
        vin: vin(`T${tag}`),
        make: 'Skoda',
        model: 'Octavia',
        year: 2016,
        allowance: 5000,
        actual_value: actualValue,
      })
      .expect(200);
    const purchaseId = tradeIn.body.trade_in_purchase.id as string;
    const finalized = await request(http())
      .post(`/api/vehicle-sales/${saleId}/finalize`)
      .set('Authorization', auth())
      .expect(201);
    if (receiveTradeIn) {
      await request(http())
        .post(`/api/vehicle-purchases/${purchaseId}/receive`)
        .set('Authorization', auth())
        .expect(201);
    }
    const invoiceId = finalized.body.invoice.id as string;
    await creditInvoiceInFull(suite, invoiceId);
    return { saleId, vehicleId, purchaseId, invoiceId };
  }

  const ledgerTotal = async (
    purchaseId: string,
    entryType: 'PURCHASE' | 'ADJUSTMENT',
  ) =>
    (
      await suite.prisma.vehicleLedgerEntry.findMany({
        where: { vehicle_purchase_id: purchaseId, entry_type: entryType },
      })
    ).reduce((sum, row) => sum + Number(row.amount), 0);

  const status = async (saleId: string) =>
    (
      await request(http())
        .get(`/api/vehicle-sales/${saleId}/reversal`)
        .set('Authorization', auth())
        .expect(200)
    ).body;

  const takeBack = (saleId: string, body: object) =>
    request(http())
      .post(`/api/vehicle-sales/${saleId}/reverse`)
      .set('Authorization', auth())
      .send(body);

  const purchaseOf = (id: string) =>
    suite.prisma.vehiclePurchase.findFirstOrThrow({ where: { id } });

  const customerCredit = async (invoiceId: string) =>
    (
      await request(http())
        .get(`/api/invoices/${invoiceId}/settlement`)
        .set('Authorization', auth())
        .expect(200)
    ).body.invoiceCredit;

  it('keeps the traded-in car by default: purchase unchanged, its value owed to the customer', async () => {
    const sold = await soldAndCredited('KEEP1', true);
    const before = await purchaseOf(sold.purchaseId);
    expect(await status(sold.saleId)).toMatchObject({
      eligible: true,
      tradeIn: {
        vehicleLabel: '2016 Skoda Octavia',
        returnBlockedCode: null,
      },
    });

    await takeBack(sold.saleId, {}).expect(201);

    expect(await purchaseOf(sold.purchaseId)).toEqual(before);
    expect(await customerCredit(sold.invoiceId)).toBe('5000.00');
    const stockCar = await suite.prisma.vehicle.findFirstOrThrow({
      where: { id: sold.vehicleId },
    });
    expect(stockCar.stock_status).toBe('IN_STOCK');
    expect(stockCar.stock_cost_basis?.toFixed(2)).toBe('10000.00');
    const tradeInCar = await suite.prisma.vehicle.findFirstOrThrow({
      where: { id: before.vehicle_id! },
    });
    expect(tradeInCar.stock_status).toBe('IN_STOCK');
  });

  it('AUT-4240: a returned car with an actual value takes back purchase price and excess', async () => {
    const sold = await soldAndCredited('ACT01', true, 4000);
    expect(await ledgerTotal(sold.purchaseId, 'PURCHASE')).toBeCloseTo(4000, 2);
    expect(await ledgerTotal(sold.purchaseId, 'ADJUSTMENT')).toBeCloseTo(
      1000,
      2,
    );

    await takeBack(sold.saleId, { trade_in: 'RETURN' }).expect(201);

    expect(await ledgerTotal(sold.purchaseId, 'PURCHASE')).toBeCloseTo(0, 2);
    expect(await ledgerTotal(sold.purchaseId, 'ADJUSTMENT')).toBeCloseTo(0, 2);
  });

  it('returns the car while an invoice is issued at the same site', async () => {
    const sold = await soldAndCredited('LOCK1', true);

    const response = await sendWhileIssueHoldsSite(
      {
        prisma: suite.basePrisma,
        tenantPrisma: suite.prisma,
        tenantId: suite.tenantId,
        siteId: (await purchaseOf(sold.purchaseId)).site_id!,
      },
      () => takeBack(sold.saleId, { trade_in: 'RETURN' }),
    );

    expect(response.status).toBe(201);
  }, 30_000);

  /** Sells the traded-in car for 6000 and returns the margin VAT of that invoice. */
  async function resell(purchaseId: string) {
    const { vehicle_id } = await purchaseOf(purchaseId);
    const sale = await request(http())
      .post('/api/vehicle-sales')
      .set('Authorization', auth())
      .send({
        vehicle_id,
        customer_id: suite.buyerId,
        sale_price: 6000,
      })
      .expect(201);
    const finalized = await request(http())
      .post(`/api/vehicle-sales/${sale.body.id}/finalize`)
      .set('Authorization', auth())
      .expect(201);
    return Number(finalized.body.invoice.total_tax);
  }

  it.each([
    ['booked in before the take-back', 'KEEP2', true],
    ['booked in after the take-back', 'KEEP3', false],
  ])(
    'AUT-4240: a kept car %s costs the agreed amount',
    async (_name, tag, receiveFirst) => {
      const sold = await soldAndCredited(tag, receiveFirst, 4000);
      expect((await status(sold.saleId)).tradeIn.correctByHand).toBe(false);

      await takeBack(sold.saleId, { trade_in: 'KEEP' }).expect(201);
      if (!receiveFirst) {
        await request(http())
          .post(`/api/vehicle-purchases/${sold.purchaseId}/receive`)
          .set('Authorization', auth())
          .expect(201);
      }

      expect(
        (await purchaseOf(sold.purchaseId)).trade_in_actual_value,
      ).toBeNull();
      expect(await ledgerTotal(sold.purchaseId, 'PURCHASE')).toBeCloseTo(
        5000,
        2,
      );
      expect(await ledgerTotal(sold.purchaseId, 'ADJUSTMENT')).toBeCloseTo(
        0,
        2,
      );
      // (6000 - 5000) / 6 at 20 %.
      expect(await resell(sold.purchaseId)).toBeCloseTo(166.67, 2);
    },
  );

  it('AUT-4240: keeping a car that is already resold leaves its split to correct by hand', async () => {
    const sold = await soldAndCredited('KEEP4', true, 4000);
    expect(await resell(sold.purchaseId)).toBeCloseTo(333.33, 2);
    expect((await status(sold.saleId)).tradeIn.correctByHand).toBe(true);

    await takeBack(sold.saleId, { trade_in: 'KEEP' }).expect(201);

    expect(await ledgerTotal(sold.purchaseId, 'PURCHASE')).toBeCloseTo(4000, 2);
    const audit = await suite.prisma.auditLog.findFirstOrThrow({
      where: { entity_type: 'VehicleSale', entity_id: sold.saleId },
      orderBy: { occurred_at: 'desc' },
    });
    expect(audit.after).toMatchObject({
      trade_in_excess_by_hand: '1000.00',
    });
  });

  it('returns a booked-in car: purchase cancelled, owner set back, nothing owed for it', async () => {
    const sold = await soldAndCredited('RET01', true);
    const { vehicle_id: tradeInVehicleId } = await purchaseOf(sold.purchaseId);

    await takeBack(sold.saleId, { trade_in: 'RETURN' }).expect(201);

    expect((await purchaseOf(sold.purchaseId)).status).toBe('CANCELLED');
    const tradeInCar = await suite.prisma.vehicle.findFirstOrThrow({
      where: { id: tradeInVehicleId! },
    });
    expect(tradeInCar).toMatchObject({
      inventory_role: 'CUSTOMER',
      stock_status: null,
      customer_id: suite.buyerId,
    });
    const entries = await suite.prisma.vehicleLedgerEntry.findMany({
      where: { vehicle_purchase_id: sold.purchaseId },
    });
    expect(
      entries.reduce((sum, row) => sum + Number(row.amount), 0),
    ).toBeCloseTo(0, 2);
    expect(await customerCredit(sold.invoiceId)).toBe('0.00');
    const offset = await suite.prisma.payment.findFirstOrThrow({
      where: { invoice_id: sold.invoiceId, method: 'TRADE_IN_OFFSET' },
    });
    expect(offset.status).toBe('REVERSED');
    const settlement = await request(http())
      .get(`/api/invoices/${sold.invoiceId}/settlement`)
      .set('Authorization', auth())
      .expect(200);
    expect(settlement.body.bankPayments).toEqual([
      expect.objectContaining({
        method: 'TRADE_IN_OFFSET',
        status: 'REVERSED',
        reversalReason: null,
      }),
    ]);
    const stockCar = await suite.prisma.vehicle.findFirstOrThrow({
      where: { id: sold.vehicleId },
    });
    expect(stockCar.stock_status).toBe('IN_STOCK');
  });

  it('returns a car that was never booked in by cancelling its draft purchase', async () => {
    const sold = await soldAndCredited('RET02', false);
    await takeBack(sold.saleId, { trade_in: 'RETURN' }).expect(201);
    expect((await purchaseOf(sold.purchaseId)).status).toBe('CANCELLED');
    expect(await customerCredit(sold.invoiceId)).toBe('0.00');
  });

  it('refuses the return of a reserved car and changes nothing, then still allows keeping it', async () => {
    const sold = await soldAndCredited('RES01', true);
    const { vehicle_id: tradeInVehicleId } = await purchaseOf(sold.purchaseId);
    await suite.prisma.vehicle.update({
      where: { id: tradeInVehicleId! },
      data: {
        stock_status: 'RESERVED',
        reserved_for_customer_id: suite.sellerCustomerId,
      },
    });
    expect((await status(sold.saleId)).tradeIn.returnBlockedCode).toBe(
      'VEHICLE_PURCHASE_REVERSAL_RESERVED',
    );

    const refused = await takeBack(sold.saleId, { trade_in: 'RETURN' }).expect(
      409,
    );
    expect(refused.body.code).toBe('VEHICLE_PURCHASE_REVERSAL_RESERVED');
    const sale = await suite.prisma.vehicleSale.findFirstOrThrow({
      where: { id: sold.saleId },
    });
    expect(sale.status).toBe('INVOICED');
    expect((await purchaseOf(sold.purchaseId)).status).toBe('RECEIVED');

    await takeBack(sold.saleId, { trade_in: 'KEEP' }).expect(201);
  });

  it('rejects an unknown choice', async () => {
    const sold = await soldAndCredited('BAD01', false);
    await takeBack(sold.saleId, { trade_in: 'SCRAP' }).expect(400);
  });
});
