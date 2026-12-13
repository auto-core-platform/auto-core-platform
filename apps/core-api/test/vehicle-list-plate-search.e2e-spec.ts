import request from 'supertest';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
} from './helpers/vehicle-stock-suite.js';

describe('Vehicle list search normalises plate, VIN and multi-word search (e2e, AUT-1743, AUT-1744)', () => {
  let suite: Awaited<ReturnType<typeof createVehicleStockSuite>>;
  let golfId: string;
  let hyphenNameVehicleId: string;
  let scopeContext: string;

  beforeAll(async () => {
    suite = await createVehicleStockSuite();
    const owner = await suite.prisma.customer.create({
      data: {
        tenant_id: suite.tenantId,
        first_name: 'Max',
        last_name: 'Mustermann',
      },
    });
    const golf = await suite.prisma.vehicle.create({
      data: {
        tenant_id: suite.tenantId,
        customer_id: owner.id,
        make: 'Volkswagen',
        model: 'Golf VII',
        year: 2019,
        plate: 'W-12345AB',
        plate_normalized: 'W12345AB',
        vin: 'VWZZZ12345678901',
      },
    });
    golfId = golf.id;
    const hyphenOwner = await suite.prisma.customer.create({
      data: {
        tenant_id: suite.tenantId,
        first_name: 'Erika',
        last_name: 'Muster-Mann',
      },
    });
    const polo = await suite.prisma.vehicle.create({
      data: {
        tenant_id: suite.tenantId,
        customer_id: hyphenOwner.id,
        make: 'Volkswagen',
        model: 'Polo',
        year: 2020,
        plate: 'G-98765XY',
        plate_normalized: 'G98765XY',
        vin: 'WVWZZZ9876543210A',
      },
    });
    hyphenNameVehicleId = polo.id;
    const handshake = await request(suite.app.getHttpServer())
      .post('/api/auth/scope-context')
      .set('Authorization', `Bearer ${suite.authToken}`)
      .expect(200);
    scopeContext = (handshake.body as { scopeContext: string }).scopeContext;
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  async function ids(query: string, token = suite.authToken) {
    const req = request(suite.app.getHttpServer())
      .get(`/api/vehicles?${query}`)
      .set('Authorization', `Bearer ${token}`);
    const res = await (
      query.includes('pagination=cursor')
        ? req.set(SCOPE_CONTEXT_HEADER, scopeContext)
        : req
    ).expect(200);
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

  it.each([
    'VWZZZ-1234-5678-901',
    'VWZZZ 1234 5678 901',
    'vwzzz12345678901',
    'vwzzz-1234 5678-901',
  ])('finds the Golf for VIN input %s', async (search) => {
    const q = `search=${encodeURIComponent(search)}`;
    expect(await ids(q)).toContain(golfId);
    expect(await ids(`${q}&pagination=cursor&limit=10`)).toContain(golfId);
  });

  it('still matches a customer name containing a hyphen', async () => {
    expect(await ids('search=Muster-Mann')).toContain(hyphenNameVehicleId);
  });

  it('does not leak the vehicle to another tenant', async () => {
    expect(await ids('search=w12345ab', suite.otherAuthToken)).not.toContain(
      golfId,
    );
  });

  it('returns nothing for an unknown plate', async () => {
    expect(await ids('search=X99999ZZ')).toEqual([]);
  });

  it.each(['VW Golf', 'Volkswagen Golf', 'Max Mustermann', 'Mustermann Golf'])(
    'finds the Golf for the two-word search %s in offset and cursor mode (AUT-1744)',
    async (search) => {
      const q = `search=${encodeURIComponent(search)}`;
      expect(await ids(q)).toContain(golfId);
      expect(await ids(`${q}&pagination=cursor&limit=10`)).toContain(golfId);
    },
  );

  it('requires every word to match (AUT-1744)', async () => {
    expect(await ids('search=Mustermann%20Passat')).not.toContain(golfId);
  });

  it('does not leak the two-word match to another tenant (AUT-1744)', async () => {
    expect(
      await ids('search=Max%20Mustermann', suite.otherAuthToken),
    ).not.toContain(golfId);
  });
});
