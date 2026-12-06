import request from 'supertest';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
} from './helpers/vehicle-stock-suite.js';

describe('Vehicle list search normalises plate and VIN (e2e, AUT-1743)', () => {
  let suite: Awaited<ReturnType<typeof createVehicleStockSuite>>;
  let golfId: string;

  beforeAll(async () => {
    suite = await createVehicleStockSuite();
    const golf = await suite.prisma.vehicle.create({
      data: {
        tenant_id: suite.tenantId,
        make: 'Volkswagen',
        model: 'Golf VII',
        year: 2019,
        plate: 'W-12345AB',
        plate_normalized: 'W12345AB',
        vin: 'VWZZZ12345678901',
      },
    });
    golfId = golf.id;
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  async function ids(query: string, token = suite.authToken) {
    const res = await request(suite.app.getHttpServer())
      .get(`/api/vehicles?${query}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return (res.body.data as Array<{ id: string }>).map((v) => v.id);
  }

  it.each(['W 12345AB', 'w12345ab', 'W12345AB', 'W-12345AB'])(
    'finds the Golf for plate input %s in offset and cursor mode',
    async (search) => {
      const q = `search=${encodeURIComponent(search)}`;
      expect(await ids(q)).toContain(golfId);
      expect(await ids(`${q}&pagination=cursor&limit=10`)).toContain(golfId);
    },
  );

  it('finds the Golf for a VIN typed with spaces', async () => {
    expect(
      await ids(`search=${encodeURIComponent('VWZZZ 1234 5678 901')}`),
    ).toContain(golfId);
  });

  it('does not leak the vehicle to another tenant', async () => {
    expect(await ids('search=w12345ab', suite.otherAuthToken)).not.toContain(
      golfId,
    );
  });

  it('returns nothing for an unknown plate', async () => {
    expect(await ids('search=X99999ZZ')).toEqual([]);
  });
});
