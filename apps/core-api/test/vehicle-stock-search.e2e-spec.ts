import request from 'supertest';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
} from './helpers/vehicle-stock-suite.js';
import type { VehicleStockSuite } from './helpers/vehicle-stock-suite.js';

describe('Vehicle stock search (e2e, AUT-3591)', () => {
  let suite: VehicleStockSuite;
  let audi: string;
  let bmw: string;
  let volvo: string;
  let skoda: string;
  let audiPurchaseNumber: string;

  beforeAll(async () => {
    suite = await createVehicleStockSuite();
    const create = async (tag: string, data: Record<string, unknown>) => {
      const { purchase, received } = await suite.createAndReceive({
        vin: vin(tag),
        sellerType: 'VENDOR',
      });
      await suite.prisma.vehicle.update({
        where: { id: received.vehicle_id },
        data,
      });
      return {
        id: received.vehicle_id as string,
        purchaseNumber: purchase.purchase_number as string,
      };
    };
    const first = await create('AUDI0201', {
      make: 'Audi',
      model: 'A4',
      year: 2019,
      color: 'Weiß',
      plate: 'W-E12 5AB',
      plate_normalized: 'WE125AB',
    });
    audi = first.id;
    audiPurchaseNumber = first.purchaseNumber;
    bmw = (
      await create('BMW', {
        make: 'BMW',
        model: '320d',
        plate: 'B–12345',
        plate_normalized: 'B12345',
      })
    ).id;
    volvo = (await create('VOLVO', { make: 'Volvo', model: 'V60' })).id;
    skoda = (await create('SKODA', { make: 'Škoda', model: 'Octavia' })).id;
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  const get = (path: string, token = suite.authToken) =>
    request(suite.app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

  const listIds = async (search: string, token = suite.authToken) => {
    const res = await get(
      `/api/vehicle-stock?limit=100&search=${encodeURIComponent(search)}`,
      token,
    );
    return (res.body.data as Array<{ id: string }>).map((row) => row.id).sort();
  };

  const reportIds = async (q: string) => {
    const res = await get(
      `/api/vehicle-stock/reports/stock-age?limit=100&q=${encodeURIComponent(q)}`,
    );
    return (res.body.data as Array<{ id: string }>).map((row) => row.id);
  };

  const stockHits = async (q: string, token = suite.authToken) => {
    const res = await get(
      `/api/search?types=stock_vehicle&q=${encodeURIComponent(q)}`,
      token,
    );
    const groups = res.body.groups as Array<{
      results: Array<{ id: string; title: string; fuzzy?: boolean }>;
    }>;
    return groups.flatMap((group) => group.results);
  };

  it.each([
    ['Audi A4', () => audi],
    ['A4 Audi', () => audi],
    ['BMW 320d', () => bmw],
    // AUT-3640: the stored normalised plate has no dash, so the typed en dash must not count.
    ['B–12345', () => bmw],
    ['Volvo V60', () => volvo],
    ['Skoda', () => skoda],
    ['skoda octavia', () => skoda],
    ['Audi', () => audi],
    ['0201', () => audi],
    ['E12 5', () => audi],
    ['Audi weiß 2019', () => audi],
    ['Audi weiss', () => audi],
  ])('finds the car for "%s" in list, report and Strg+K', async (q, id) => {
    expect(await listIds(q)).toContain(id());
    expect(await reportIds(q)).toContain(id());
    expect((await stockHits(q)).map((hit) => hit.id)).toContain(id());
  });

  it('finds the car by its purchase number', async () => {
    expect(await listIds(audiPurchaseNumber)).toEqual([audi]);
    expect(await reportIds(audiPurchaseNumber)).toEqual([audi]);
    expect((await stockHits(audiPurchaseNumber)).map((hit) => hit.id)).toEqual([
      audi,
    ]);
  });

  it('ignores accents in purchase drafts without a matching stock car', async () => {
    const draft = await request(suite.app.getHttpServer())
      .post('/api/vehicle-purchases')
      .set('Authorization', `Bearer ${suite.authToken}`)
      .send({
        seller_type: 'VENDOR',
        vendor_id: suite.vendorId,
        vin: vin('DRAFTCIT'),
        make: 'Citroën',
        model: 'C3',
        year: 2021,
        purchase_price: 8000,
      })
      .expect(201);

    const res = await get(
      '/api/vehicle-stock?stock_status=PURCHASE_DRAFT&search=Citroen',
    );

    expect((res.body.data as Array<{ id: string }>).map((r) => r.id)).toEqual([
      draft.body.id,
    ]);
  });

  it('requires every word to match', async () => {
    expect(await listIds('Audi 320d')).toEqual([]);
    expect(await reportIds('Audi 320d')).toEqual([]);
  });

  it.each(['%', '_'])('treats "%s" as a normal character', async (q) => {
    expect(await listIds(q)).toEqual([]);
    expect(await reportIds(q)).toEqual([]);
  });

  it('returns no list hit for a typo but offers the make as similar result', async () => {
    expect(await listIds('Volvvo')).toEqual([]);
    expect(await stockHits('Volvvo')).toEqual([
      expect.objectContaining({ id: volvo, title: 'Volvo V60', fuzzy: true }),
    ]);
  });

  it('keeps the search inside the tenant', async () => {
    for (const q of ['Audi A4', 'Skoda', audiPurchaseNumber]) {
      expect(await listIds(q, suite.otherAuthToken)).toEqual([]);
      expect(await stockHits(q, suite.otherAuthToken)).toEqual([]);
    }
  });
});
