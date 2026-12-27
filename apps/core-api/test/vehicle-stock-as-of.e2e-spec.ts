import request from 'supertest';
import { viennaIsoDay } from '../src/vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { useVehicleStockSuite, vin } from './helpers/vehicle-stock-suite.js';

/** AUT-3608: the dealer stock of a past day, rebuilt from purchases, sales and the vehicle ledger. */
describe('Vehicle stock value at a past day (e2e)', () => {
  const suite = useVehicleStockSuite();
  const DAY_MS = 24 * 60 * 60 * 1000;
  const http = () => suite.app.getHttpServer();
  const daysAgo = (days: number) =>
    viennaIsoDay(new Date(Date.now() - days * DAY_MS));

  /** Moves everything booked for the car so far into the past, as if it had happened then. */
  async function age(vehicleId: string, days: number) {
    const back = (date: Date) => new Date(date.getTime() - days * DAY_MS);
    const where = { vehicle_id: vehicleId, tenant_id: suite.tenantId };
    for (const row of await suite.prisma.vehicleLedgerEntry.findMany({
      where,
    })) {
      await suite.prisma.vehicleLedgerEntry.update({
        where: { id: row.id },
        data: {
          posting_date: back(row.posting_date),
          createdAt: back(row.createdAt),
        },
      });
    }
    for (const purchase of await suite.prisma.vehiclePurchase.findMany({
      where,
    })) {
      await suite.prisma.vehiclePurchase.update({
        where: { id: purchase.id },
        data: {
          received_at: purchase.received_at && back(purchase.received_at),
        },
      });
    }
  }

  async function receive(tag: string, price = 10000) {
    const { received } = await suite.createAndReceive({
      vin: vin(tag),
      sellerType: 'VENDOR',
      price,
    });
    return received.vehicle_id as string;
  }

  async function bookCost(vehicleId: string, amount: number) {
    await request(http())
      .post(`/api/vehicle-stock/${vehicleId}/costs`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .send({ amount, category: 'TRANSPORT' })
      .expect(201);
  }

  async function sell(vehicleId: string) {
    const auth = `Bearer ${suite.authToken}`;
    const sale = await request(http())
      .post('/api/vehicle-sales')
      .set('Authorization', auth)
      .send({
        vehicle_id: vehicleId,
        customer_id: suite.buyerId,
        sale_price: 15000,
      })
      .expect(201);
    await request(http())
      .post(`/api/vehicle-sales/${sale.body.id}/finalize`)
      .set('Authorization', auth)
      .expect(201);
  }

  async function report(
    query: Record<string, string>,
    token = suite.authToken,
  ) {
    const res = await request(http())
      .get('/api/vehicle-stock/reports/stock-age')
      .query({ limit: 100, ...query })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const body = res.body as {
      as_of: string;
      data: { id: string; cost_basis: string; site_id: string }[];
      summary: { totals: { count: number; cost_basis: string } };
    };
    return {
      ...body,
      cost: (id: string) => body.data.find((row) => row.id === id)?.cost_basis,
    };
  }

  it('lists the car sold afterwards with its cost of that day, without later cars and later costs', async () => {
    const soldLater = await receive('ASOF-SOLD');
    await bookCost(soldLater, 500);
    const kept = await receive('ASOF-KEPT', 8000);
    await age(soldLater, 30);
    await age(kept, 30);

    await sell(soldLater);
    await bookCost(kept, 700);
    const later = await receive('ASOF-LATER');

    const past = await report({ asOf: daysAgo(10) });
    expect(past.as_of).toBe(daysAgo(10));
    expect(past.cost(soldLater)).toBe('10500.00');
    expect(past.cost(kept)).toBe('8000.00');
    expect(past.cost(later)).toBeUndefined();
    expect(past.summary.totals).toMatchObject({
      count: 2,
      cost_basis: '18500.00',
    });

    const now = await report({});
    expect(now.cost(soldLater)).toBeUndefined();
    expect(now.cost(kept)).toBe('8700.00');
    // Today, asked for by date, is the same report as without a date.
    const today = await report({ asOf: daysAgo(0) });
    expect(today.summary.totals).toEqual(now.summary.totals);
  });

  it('counts a bought back car only with the purchase that was valid on that day', async () => {
    const vehicleId = await receive('ASOF-BACK');
    await age(vehicleId, 20);
    await sell(vehicleId);
    await age(vehicleId, 10);
    const { received } = await suite.createAndReceive({
      vin: vin('ASOF-BACK'),
      sellerType: 'CUSTOMER',
      price: 12000,
      extra: { customer_id: suite.buyerId },
    });
    expect(received.vehicle_id).toBe(vehicleId);

    expect((await report({ asOf: daysAgo(20) })).cost(vehicleId)).toBe(
      '10000.00',
    );
    expect(
      (await report({ asOf: daysAgo(5) })).cost(vehicleId),
    ).toBeUndefined();
    expect((await report({ asOf: daysAgo(0) })).cost(vehicleId)).toBe(
      '12000.00',
    );
  });

  it('keeps a car at the site it stood on that day', async () => {
    const vehicleId = await receive('ASOF-MOVE');
    await age(vehicleId, 15);
    const car = await suite.prisma.vehicle.findFirstOrThrow({
      where: { id: vehicleId, tenant_id: suite.tenantId },
      select: { site_id: true, location_id: true },
    });
    const { site, lot } = await suite.createAdditionalLotSite({
      code: 'ASOF2',
      grantMembership: true,
    });
    let fromLot = car.location_id;
    if (!fromLot) {
      const mainLot = await suite.prisma.storageLocation.create({
        data: {
          tenant_id: suite.tenantId,
          site_id: car.site_id!,
          code: 'ASOF-LOT',
          name: 'Main Lot',
          type: 'vehicle_lot',
        },
      });
      await suite.prisma.vehicle.updateMany({
        where: { id: vehicleId, tenant_id: suite.tenantId },
        data: { location_id: mainLot.id },
      });
      fromLot = mainLot.id;
    }
    await request(http())
      .post(`/api/vehicle-stock/${vehicleId}/move-site`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .send({
        toSiteId: site.id,
        toLocationId: lot.id,
        expectedLocationId: fromLot,
      })
      .expect(201);

    const past = await report({ asOf: daysAgo(5), siteId: car.site_id! });
    expect(past.cost(vehicleId)).toBe('10000.00');
    const target = await report({ asOf: daysAgo(5), siteId: site.id });
    expect(target.cost(vehicleId)).toBeUndefined();
  });

  it('shows nothing of another tenant and rejects a future or unreal day', async () => {
    const other = await report({ asOf: daysAgo(1) }, suite.otherAuthToken);
    expect(other.data).toEqual([]);
    // 30 February of last year: a past day that does not exist.
    const unreal = `${Number(daysAgo(0).slice(0, 4)) - 1}-02-30`;
    for (const asOf of [daysAgo(-2), unreal, 'yesterday']) {
      await request(http())
        .get('/api/vehicle-stock/reports/stock-age')
        .query({ asOf })
        .set('Authorization', `Bearer ${suite.authToken}`)
        .expect(400);
    }
  });
});
