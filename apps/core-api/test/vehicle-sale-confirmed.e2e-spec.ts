import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
} from './helpers/vehicle-stock-suite.js';
import type { VehicleStockSuite } from './helpers/vehicle-stock-suite.js';

describe('AUT-4398 vehicle sale finalize against the confirmed draft (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let authToken: string;
  let buyerId: string;
  let sellerCustomerId: string;
  let createAndReceive: VehicleStockSuite['createAndReceive'];

  beforeAll(async () => {
    ({
      app,
      basePrisma,
      prisma,
      tenantId,
      otherTenantId,
      authToken,
      buyerId,
      sellerCustomerId,
      createAndReceive,
    } = await createVehicleStockSuite());
  });

  afterAll(async () => {
    await disposeVehicleStockSuite({
      app,
      basePrisma,
      prisma,
      tenantId,
      otherTenantId,
    });
  });

  const api = (method: 'post' | 'patch' | 'put', path: string) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${authToken}`);

  async function createDraft(tag: string) {
    const { received } = await createAndReceive({
      vin: vin(tag),
      sellerType: 'VENDOR',
      price: 5000,
    });
    const sale = await api('post', '/api/vehicle-sales')
      .send({
        vehicle_id: received.vehicle_id,
        customer_id: buyerId,
        sale_price: 7300,
      })
      .expect(201);
    return sale.body.id as string;
  }

  const putTradeIn = (saleId: string, allowance: number, tradeInVin: string) =>
    api('put', `/api/vehicle-sales/${saleId}/trade-in`)
      .send({
        vin: tradeInVin,
        make: 'Skoda',
        model: 'Octavia',
        year: 2016,
        allowance,
      })
      .expect(200);

  /** What the first tab still shows. */
  const shown = () => ({
    sale_price: 7300,
    customer_id: buyerId,
    trade_in: null as { vin: string; allowance: number } | null,
  });

  const finalize = (saleId: string, confirmed: ReturnType<typeof shown>) =>
    api('post', `/api/vehicle-sales/${saleId}/finalize`).send({ confirmed });

  async function written(saleId: string) {
    const sale = await prisma.vehicleSale.findFirstOrThrow({
      where: { id: saleId },
    });
    return {
      status: sale.status,
      invoices: await prisma.invoice.count({
        where: { vehicle_sale_id: saleId },
      }),
      saleLedgerEntries: await prisma.vehicleLedgerEntry.count({
        where: { vehicle_sale_id: saleId },
      }),
      numbers: (await prisma.invoiceSequence.findMany()).map((s) => s.current),
    };
  }

  async function expectRefused(
    saleId: string,
    confirmed: ReturnType<typeof shown>,
  ) {
    const before = await written(saleId);
    const res = await finalize(saleId, confirmed).expect(409);
    expect(res.body.code).toBe('VEHICLE_SALE_DRAFT_CHANGED');
    expect(await written(saleId)).toEqual({
      status: 'DRAFT',
      invoices: 0,
      saleLedgerEntries: 0,
      numbers: before.numbers,
    });
  }

  it('WHEN the price changed after it was read THEN 409 writes nothing, and the new price can be confirmed', async () => {
    const saleId = await createDraft('CONF01');
    const confirmed = shown();
    await api('patch', `/api/vehicle-sales/${saleId}`)
      .send({ sale_price: 7600 })
      .expect(200);

    await expectRefused(saleId, confirmed);

    const res = await finalize(saleId, {
      ...confirmed,
      sale_price: 7600,
    }).expect(201);
    expect(Number(res.body.invoice.total_gross)).toBe(7600);
  });

  it('WHEN the buyer changed after it was read THEN 409 writes nothing', async () => {
    const saleId = await createDraft('CONF02');
    await api('patch', `/api/vehicle-sales/${saleId}`)
      .send({ customer_id: sellerCustomerId })
      .expect(200);

    await expectRefused(saleId, shown());
  });

  it('WHEN a trade-in was added, revalued, swapped or removed THEN 409 writes nothing', async () => {
    const saleId = await createDraft('CONF03');
    const tradeInVin = vin('CONFTI1');

    await putTradeIn(saleId, 2000, tradeInVin);
    await expectRefused(saleId, shown());

    const confirmed = {
      ...shown(),
      trade_in: { vin: tradeInVin, allowance: 2000 },
    };
    await putTradeIn(saleId, 2500, tradeInVin);
    await expectRefused(saleId, confirmed);

    await putTradeIn(saleId, 2000, vin('CONFTI2'));
    await expectRefused(saleId, confirmed);

    await request(app.getHttpServer())
      .delete(`/api/vehicle-sales/${saleId}/trade-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    await expectRefused(saleId, confirmed);
  });

  it('WHEN the draft is as confirmed, trade-in included, THEN it is invoiced', async () => {
    const saleId = await createDraft('CONF04');
    const tradeInVin = vin('CONFTI4');
    await putTradeIn(saleId, 2000, tradeInVin);

    const res = await finalize(saleId, {
      ...shown(),
      trade_in: { vin: tradeInVin.toLowerCase(), allowance: 2000 },
    }).expect(201);

    // AUT-3583: the invoice carries the full price; the trade-in is a part payment.
    expect(Number(res.body.invoice.total_gross)).toBe(7300);
  });
});
