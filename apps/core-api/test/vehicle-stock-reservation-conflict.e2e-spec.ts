import request from 'supertest';
import { GlobalExceptionFilter } from '../src/common/filters/global-exception.filter.js';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
} from './helpers/vehicle-stock-suite.js';

/** AUT-3574: a reservation write must never silently replace one the seller did not see. */
describe('Vehicle reservation conflict (AUT-3574 e2e)', () => {
  let suite: Awaited<ReturnType<typeof createVehicleStockSuite>>;
  let otherBuyerId: string;

  beforeAll(async () => {
    suite = await createVehicleStockSuite({
      configureApp: (app) => app.useGlobalFilters(new GlobalExceptionFilter()),
    });
    const other = await suite.prisma.customer.create({
      data: {
        tenant_id: suite.tenantId,
        first_name: 'Max',
        last_name: 'Mustermann',
        type: 'PRIVATE',
      },
    });
    otherBuyerId = other.id;
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  async function stockVehicle(tag: string): Promise<string> {
    const { received } = await suite.createAndReceive({
      vin: vin(tag),
      sellerType: 'VENDOR',
    });
    return received.vehicle_id as string;
  }

  const patch = (vehicleId: string, body: Record<string, unknown>) =>
    request(suite.app.getHttpServer())
      .patch(`/api/vehicle-stock/${vehicleId}`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .send(body);

  const read = async (vehicleId: string) =>
    (
      await request(suite.app.getHttpServer())
        .get(`/api/vehicle-stock/${vehicleId}`)
        .set('Authorization', `Bearer ${suite.authToken}`)
        .expect(200)
    ).body;

  it('lets exactly one of two parallel reservations through and names it to the other', async () => {
    const vehicleId = await stockVehicle('RSC01');
    const reserve = (customerId: string, deposit: number) =>
      patch(vehicleId, {
        reserved_for_customer_id: customerId,
        expected_reserved_for_customer_id: null,
        expected_reserved_at: null,
        reservation_deposit: deposit,
        reservation_deposit_method: 'BANK_TRANSFER',
      });

    const responses = await Promise.all([
      reserve(suite.buyerId, 100),
      reserve(otherBuyerId, 1000),
    ]);

    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    const winner = responses.find((r) => r.status === 200)!.body;
    const loser = responses.find((r) => r.status === 409)!.body;
    expect(loser).toMatchObject({
      code: 'VEHICLE_RESERVATION_CHANGED',
      customerId: winner.reserved_for_customer_id,
      customerName: expect.any(String),
      reservedByName: expect.any(String),
      reservedAt: winner.reserved_at,
    });
    const after = await read(vehicleId);
    expect(after.reserved_for_customer_id).toBe(
      winner.reserved_for_customer_id,
    );
    expect(Number(after.reservation_deposit)).toBe(
      Number(winner.reservation_deposit),
    );
    expect(after.reservation_history).toHaveLength(1);
  });

  it('refuses a stale re-reservation and release, then keeps both deposits in the history', async () => {
    const vehicleId = await stockVehicle('RSC02');
    const first = (
      await patch(vehicleId, {
        reserved_for_customer_id: suite.buyerId,
        reservation_deposit: 1000,
        reservation_deposit_method: 'BANK_TRANSFER',
      }).expect(200)
    ).body;

    // Saw no reservation, saw an older one of the same customer, releases without having looked.
    for (const stale of [
      { reserved_for_customer_id: otherBuyerId },
      {
        reserved_for_customer_id: otherBuyerId,
        expected_reserved_for_customer_id: suite.buyerId,
        expected_reserved_at: new Date(
          Date.parse(first.reserved_at) - 1000,
        ).toISOString(),
      },
      { reserved_for_customer_id: null },
    ]) {
      const refused = await patch(vehicleId, stale).expect(409);
      expect(refused.body.code).toBe('VEHICLE_RESERVATION_CHANGED');
    }

    await patch(vehicleId, {
      reserved_for_customer_id: otherBuyerId,
      expected_reserved_for_customer_id: suite.buyerId,
      expected_reserved_at: first.reserved_at,
      reservation_deposit_resolution: 'PAID_BACK',
      reservation_deposit_payback_method: 'BANK_TRANSFER',
    }).expect(200);

    const after = await read(vehicleId);
    expect(after.reservation_deposit).toBeNull();
    expect(after.reservation_history[0]).toMatchObject({
      event: 'RESERVATION_CHANGED',
      deposit: null,
      previous_deposit: '1000.00',
    });
    expect(after.reservation_history[1]).toMatchObject({
      event: 'RESERVED',
      deposit: '1000.00',
    });
  });

  it('answers 404 to another tenant and changes nothing', async () => {
    const vehicleId = await stockVehicle('RSC03');

    await request(suite.app.getHttpServer())
      .patch(`/api/vehicle-stock/${vehicleId}`)
      .set('Authorization', `Bearer ${suite.otherAuthToken}`)
      .send({ reserved_for_customer_id: null })
      .expect(404);

    expect((await read(vehicleId)).reservation_history).toEqual([]);
  });
});
