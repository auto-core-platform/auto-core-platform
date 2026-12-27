import { randomUUID } from 'node:crypto';
import { RksvMode } from '@prisma/client';
import request from 'supertest';
import {
  createAustrianProvider,
  deleteAustrianRegisterData,
  setUpAustrianRegister,
} from './helpers/austrian-register-fixtures.js';
import {
  createRegisterTse,
  settlementOutstanding,
  tseRegisterData,
} from './helpers/register-payment-fixtures.js';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
  type VehicleStockSuite,
} from './helpers/vehicle-stock-suite.js';

/** A really finalized margin sale at the German (AUT-4489) and Austrian (AUT-4499) register. */
describe('Register payments for a margin-scheme car (e2e)', () => {
  const tse = createRegisterTse();
  const austria = createAustrianProvider();
  let suite: VehicleStockSuite;
  let siteId: string;
  let registerId: string;

  beforeAll(async () => {
    suite = await createVehicleStockSuite({
      configureModule: (builder) => austria.configure(tse.configure(builder)),
    });
    const site = await suite.prisma.site.findFirstOrThrow({
      where: { tenant_id: suite.tenantId },
    });
    siteId = site.id;
    registerId = (
      await suite.prisma.cashRegister.create({
        data: tseRegisterData(suite.tenantId, site),
      })
    ).id;
  });

  afterAll(async () => {
    await deleteAustrianRegisterData(suite.basePrisma, suite.tenantId);
    await disposeVehicleStockSuite(suite);
    austria.restoreEnv();
  });

  const send = (url: string, body?: object) =>
    request(suite.app.getHttpServer())
      .post(url)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .send(body);

  const setEntity = (data: { country_iso: 'AT' | 'DE'; rksv_mode: RksvMode }) =>
    suite.prisma.legalEntity.updateMany({
      where: { tenant_id: suite.tenantId },
      data,
    });

  async function finalizedMarginSale(tag: string) {
    await setEntity({ country_iso: 'AT', rksv_mode: RksvMode.OFF });
    const { received } = await suite.createAndReceive({
      vin: vin(tag),
      sellerType: 'VENDOR',
      price: 10000,
    });
    const sale = await send('/api/vehicle-sales', {
      vehicle_id: received.vehicle_id,
      customer_id: suite.buyerId,
      sale_price: 12000,
    }).expect(201);
    const finalized = await send(
      `/api/vehicle-sales/${sale.body.id}/finalize`,
    ).expect(201);
    expect(finalized.body.invoice.tax_mode).toBe('MARGIN_SCHEME');
    await setEntity({
      country_iso: 'DE',
      rksv_mode: RksvMode.REQUIRED_ACP_TSE,
    });
    return finalized.body.invoice.id as string;
  }

  async function pay(
    invoiceId: string,
    amount: string,
    method: 'CASH' | 'CARD',
    amlConfirmed?: boolean,
    register = registerId,
  ) {
    const base = `/api/sites/${siteId}/register-payments`;
    const opened = await send(`${base}/registers/${register}`, {
      idempotencyKey: randomUUID(),
      invoiceIds: [invoiceId],
    }).expect(200);
    return send(`${base}/${opened.body.id}/pay`, {
      lines: [{ invoiceId, amount }],
      cashAmount: method === 'CASH' ? amount : '0.00',
      cardAmount: method === 'CARD' ? amount : '0.00',
      amlConfirmed,
    });
  }

  const outstanding = (invoiceId: string) =>
    settlementOutstanding(suite.app, suite.authToken, invoiceId);

  it('case 4: WHEN 5,000.00 of a 12,000.00 margin-scheme car is paid by card THEN it is accepted and 7,000.00 stay open', async () => {
    const invoiceId = await finalizedMarginSale('REG-CARD');

    const paid = await pay(invoiceId, '5000.00', 'CARD');

    expect(paid.status).toBe(200);
    expect(paid.body.state).toBe('SIGNED');
    expect(await outstanding(invoiceId)).toBe('7000.00');
  });

  it('case 15: WHEN 6,000.00 and later 4,500.00 cash are taken for the same car invoice THEN the second needs the money laundering confirmation', async () => {
    const invoiceId = await finalizedMarginSale('REG-AML');
    expect((await pay(invoiceId, '6000.00', 'CASH')).status).toBe(200);

    const warned = await pay(invoiceId, '4500.00', 'CASH');
    expect(warned.status).toBe(422);
    expect(await outstanding(invoiceId)).toBe('6000.00');

    expect((await pay(invoiceId, '4500.00', 'CASH', true)).status).toBe(200);
    expect(await outstanding(invoiceId)).toBe('1500.00');
  });

  it('A2: WHEN a margin-scheme car of 12,000.00 is paid by card in Austria THEN ZERO is signed and no VAT is named', async () => {
    const invoiceId = await finalizedMarginSale('REG-AT');
    await setEntity({
      country_iso: 'AT',
      rksv_mode: RksvMode.REQUIRED_ACP_RKSV,
    });
    const atRegister = await setUpAustrianRegister(
      suite.app,
      suite.authToken,
      siteId,
    );

    const paid = await pay(
      invoiceId,
      '12000.00',
      'CARD',
      undefined,
      atRegister,
    );

    expect(paid.status).toBe(200);
    expect(paid.body.state).toBe('SIGNED');
    expect(await outstanding(invoiceId)).toBe('0.00');
    const signed = austria.fake.calls.find((call) =>
      call.path.endsWith(`/receipt/${paid.body.id}`),
    );
    expect(signed?.body).toMatchObject({
      schema: {
        standard_v1: {
          amounts_per_vat_rate: [{ vat_rate: 'ZERO', amount: '12000.00' }],
        },
      },
    });
    expect(JSON.stringify(signed?.body)).not.toContain('STANDARD');
  });
});
