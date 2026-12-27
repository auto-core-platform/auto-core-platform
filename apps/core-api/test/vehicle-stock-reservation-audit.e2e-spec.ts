import request from 'supertest';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
} from './helpers/vehicle-stock-suite.js';

const NOTE = 'Kunde zahlt bar, Finanzierung läuft';
const BUYER_NAME = 'Buyer Person';
// Derived from the clock the API compares against, never a literal day.
const RESERVED_UNTIL = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
  .toISOString()
  .slice(0, 10);

/** AUT-2667: the reservation journal holds IDs and structured values only; names are resolved when read. */
describe('Vehicle stock reservation audit (AUT-2667 e2e)', () => {
  let suite: Awaited<ReturnType<typeof createVehicleStockSuite>>;
  let vehicleId: string;

  beforeAll(async () => {
    suite = await createVehicleStockSuite();
    const { received } = await suite.createAndReceive({
      vin: vin('RSA01'),
      sellerType: 'VENDOR',
    });
    vehicleId = received.vehicle_id as string;
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  it('refuses a validity before today with 422 and journals nothing (AUT-3596)', async () => {
    const past = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);

    const refused = await request(suite.app.getHttpServer())
      .patch(`/api/vehicle-stock/${vehicleId}`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .send({
        reserved_for_customer_id: suite.buyerId,
        reserved_until: past,
      })
      .expect(422);

    expect(refused.body.code).toBe('RESERVATION_UNTIL_IN_PAST');
    const rows = await suite.prisma.auditLog.count({
      where: {
        tenant_id: suite.tenantId,
        entity_type: 'VehicleReservation',
        entity_id: vehicleId,
      },
    });
    expect(rows).toBe(0);
  });

  it('journals customer ID, deposit, until-date and note marker, never a name or the note', async () => {
    await request(suite.app.getHttpServer())
      .patch(`/api/vehicle-stock/${vehicleId}`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .send({
        reserved_for_customer_id: suite.buyerId,
        reserved_until: RESERVED_UNTIL,
        reservation_deposit: 500,
        reservation_deposit_method: 'BANK_TRANSFER',
        reservation_note: NOTE,
      })
      .expect(200);

    const rows = await suite.prisma.auditLog.findMany({
      where: {
        tenant_id: suite.tenantId,
        entity_type: 'VehicleReservation',
        entity_id: vehicleId,
      },
    });

    expect(rows).toHaveLength(1);
    expect(rows[0].after).toEqual({
      customer_id: suite.buyerId,
      reserved_until: RESERVED_UNTIL,
      note: '[OMITTED]',
      deposit: '500.00',
    });
    expect(rows[0].diff).toEqual({ event: 'RESERVED', note_changed: true });
    expect(JSON.stringify(rows)).not.toMatch(/Buyer|Person|Finanzierung/);
  });

  it('resolves the customer name from the customer record when the history is read', async () => {
    const detail = await request(suite.app.getHttpServer())
      .get(`/api/vehicle-stock/${vehicleId}`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .expect(200);

    expect(detail.body.reservation_history).toEqual([
      expect.objectContaining({
        event: 'RESERVED',
        customer_name: BUYER_NAME,
        previous_customer_name: null,
        reserved_until: RESERVED_UNTIL,
        deposit: '500.00',
        note: null,
      }),
    ]);
  });

  it('keeps the deposit on the sale after finalize, visible to its tenant only (AUT-3575)', async () => {
    const server = suite.app.getHttpServer();
    const auth = { Authorization: `Bearer ${suite.authToken}` };
    const sale = await request(server)
      .post('/api/vehicle-sales')
      .set(auth)
      .send({
        vehicle_id: vehicleId,
        customer_id: suite.buyerId,
        sale_price: 15000,
      })
      .expect(201);
    const url = `/api/vehicle-sales/${sale.body.id}`;
    const draft = await request(server).get(url).set(auth).expect(200);
    expect(Number(draft.body.reservation_deposit)).toBe(500);

    await request(server).post(`${url}/finalize`).set(auth).expect(201);

    const invoiced = await request(server).get(url).set(auth).expect(200);
    expect(Number(invoiced.body.reservation_deposit)).toBe(500);
    const vehicle = await suite.prisma.vehicle.findFirstOrThrow({
      where: { tenant_id: suite.tenantId, id: vehicleId },
    });
    expect(vehicle.reservation_deposit).toBeNull();
    await request(server)
      .get(url)
      .set('Authorization', `Bearer ${suite.otherAuthToken}`)
      .expect(404);
  });
});
