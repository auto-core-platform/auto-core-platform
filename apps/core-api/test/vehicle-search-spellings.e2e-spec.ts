import request from 'supertest';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { findVehicleDuplicateCandidates } from '../src/vehicle/vehicle-duplicate-check.js';
import { plateSearchKey } from '../src/vehicle/vehicle-plate.util.js';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
} from './helpers/vehicle-stock-suite.js';

type Seed = {
  make: string;
  model: string;
  year?: number;
  plate?: string;
  vin?: string;
  owner?: 'huber' | 'berger' | 'mueller';
};

const SEEDS = {
  guessing: { make: 'Audi', model: 'A4', plate: 'GÜ-123AB' },
  moel: { make: 'Audi', model: 'A6', plate: 'M-ÖL 1234' },
  woe: { make: 'Audi', model: 'Q5', plate: 'WÖ-77X' },
  wien: { make: 'Audi', model: 'Q3', plate: 'W-12345AB' },
  citroen: { make: 'Citroën', model: 'C3', vin: 'VF7SXHMZ6JT012345' },
  golf: {
    make: 'Volkswagen',
    model: 'Golf',
    year: 2021,
    plate: 'L-4711AA',
    owner: 'huber',
  },
  oldGolf: { make: 'Volkswagen', model: 'Golf', year: 2015, owner: 'berger' },
  skodaAccent: { make: 'Škoda', model: 'Octavia' },
  skodaPlain: { make: 'Skoda', model: 'Fabia' },
  troc: {
    make: 'Volkswagen',
    model: 'T-Roc',
    owner: 'mueller',
  },
  mercedes: { make: 'Mercedes-Benz', model: 'C 200' },
  vinLetters: { make: 'Seat', model: 'Ibiza', vin: 'VSSZZZ6JZMB123456' },
} satisfies Record<string, Seed>;

type Name = keyof typeof SEEDS;

describe('Vehicle search spellings, phone and model year (e2e, AUT-3640)', () => {
  let suite: Awaited<ReturnType<typeof createVehicleStockSuite>>;
  let scopeContext: string;
  const ids = {} as Record<Name, string>;

  beforeAll(async () => {
    suite = await createVehicleStockSuite();
    const owners = {
      huber: await suite.prisma.customer.create({
        data: {
          tenant_id: suite.tenantId,
          first_name: 'Anna',
          last_name: 'Huber',
          phone: '+43 660 1234567',
          phone_digits: '06601234567',
        },
      }),
      mueller: await suite.prisma.customer.create({
        data: {
          tenant_id: suite.tenantId,
          first_name: 'Eva',
          last_name: 'Müller-Huber',
        },
      }),
      berger: await suite.prisma.customer.create({
        data: {
          tenant_id: suite.tenantId,
          first_name: 'Karl',
          last_name: 'Berger',
        },
      }),
    };
    for (const [name, seed] of Object.entries(SEEDS) as [Name, Seed][]) {
      const { owner, year = 2019, ...data } = seed;
      const row = await suite.prisma.vehicle.create({
        data: {
          tenant_id: suite.tenantId,
          customer_id: owner ? owners[owner].id : null,
          year,
          ...data,
        },
      });
      ids[name] = row.id;
    }
    const handshake = await request(suite.app.getHttpServer())
      .post('/api/auth/scope-context')
      .set('Authorization', `Bearer ${suite.authToken}`)
      .expect(200);
    scopeContext = (handshake.body as { scopeContext: string }).scopeContext;
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  const get = (path: string, token: string) =>
    request(suite.app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${token}`);

  async function listIds(term: string) {
    const res = await get(
      `/api/vehicles?pagination=cursor&limit=50&search=${encodeURIComponent(term)}`,
      suite.authToken,
    )
      .set(SCOPE_CONTEXT_HEADER, scopeContext)
      .expect(200);
    return (res.body.data as { id: string }[]).map((v) => v.id);
  }

  async function searchHits(term: string, token = suite.authToken) {
    const res = await get(
      `/api/search?types=vehicle&limit=10&q=${encodeURIComponent(term)}`,
      token,
    ).expect(200);
    const groups = res.body.groups as {
      type: string;
      results: { id: string; fuzzy?: true }[];
    }[];
    return groups.find((g) => g.type === 'vehicle')?.results ?? [];
  }

  const exactSearchIds = async (term: string) =>
    (await searchHits(term)).filter((hit) => !hit.fuzzy).map((hit) => hit.id);

  it.each<[string, Name]>([
    ['GUE-123AB', 'guessing'],
    ['GU-123AB', 'guessing'],
    ['MOEL1234', 'moel'],
    ['WOE77X', 'woe'],
    ['W–12345AB', 'wien'],
    ['Citroen', 'citroen'],
    ['VF7SXHMZ6JTO12345', 'citroen'],
    ['0660 1234567', 'golf'],
    ['2021 Golf', 'golf'],
    ['Huber Golf', 'golf'],
    ['MB', 'mercedes'],
    ['T–Roc', 'troc'],
    ['Müller–Huber', 'troc'],
  ])(
    'WHEN "%s" is searched THEN the list and Strg+K find the vehicle',
    async (term, name) => {
      expect(await listIds(term)).toContain(ids[name]);
      expect(await exactSearchIds(term)).toContain(ids[name]);
    },
  );

  it('WHEN "2021 Golf" is searched THEN the Golf of another year is left out', async () => {
    expect(await listIds('2021 Golf')).toEqual([ids.golf]);
  });

  it('WHEN "Škoda" or "skoda" is searched THEN both give the same vehicles', async () => {
    const expected = [ids.skodaAccent, ids.skodaPlain].sort();
    for (const term of ['Škoda', 'skoda']) {
      expect((await listIds(term)).sort()).toEqual(expected);
      expect((await exactSearchIds(term)).sort()).toEqual(expected);
    }
  });

  it('WHEN "MB" is searched THEN VIN letters alone are no hit', async () => {
    expect(await listIds('MB')).not.toContain(ids.vinLetters);
  });

  it.each(['Golv', 'Wolkswagen', 'Hubr'])(
    'WHEN "%s" leaves the list empty THEN the Golf is offered as "did you mean"',
    async (term) => {
      expect(await listIds(term)).toEqual([]);
      expect(await searchHits(term)).toContainEqual(
        expect.objectContaining({ id: ids.golf, fuzzy: true }),
      );
    },
  );

  it('WHEN nothing matches THEN the list and Strg+K are empty', async () => {
    expect(await listIds('Qqqzzz 99')).toEqual([]);
    expect(await searchHits('Qqqzzz 99')).toEqual([]);
  });

  it('WHEN another tenant searches the same terms THEN nothing leaks', async () => {
    for (const term of ['GUE-123AB', 'Golv', '0660 1234567']) {
      expect(await searchHits(term, suite.otherAuthToken)).toEqual([]);
    }
  });

  it('WHEN a duplicate is checked for "GUE 123AB" THEN the stored "GÜ-123AB" is a candidate', async () => {
    const candidates = await findVehicleDuplicateCandidates(
      suite.prisma,
      suite.tenantId,
      { plate: 'GUE 123AB' },
    );
    expect(candidates).toEqual([
      expect.objectContaining({
        vehicle_id: ids.guessing,
        match_reasons: ['plate'],
      }),
    ]);
  });

  it('WHEN the database folds a plate THEN it agrees with plateSearchKey', async () => {
    const plates = [
      'GÜ-123AB',
      'm-öl 1234',
      'WÖ-77X',
      'WOE 77X',
      'B—1\u00ad2\u221234',
      'ŠK.1ß',
      ' - ',
    ];
    for (const plate of plates) {
      const row = await suite.prisma.vehicle.create({
        data: {
          tenant_id: suite.tenantId,
          make: 'Parity',
          model: 'Plate',
          year: 2020,
          plate,
        },
        select: { id: true },
      });
      const stored = await suite.prisma.vehicle.findFirstOrThrow({
        where: { id: row.id },
        select: { plate_search_key: true },
      });
      expect({ plate, key: stored.plate_search_key }).toEqual({
        plate,
        key: plateSearchKey(plate),
      });
    }
  });

  it('WHEN a plate is stored with a dash from an e-mail THEN the normalised column holds no dash', async () => {
    const res = await request(suite.app.getHttpServer())
      .post('/api/vehicles')
      .set('Authorization', `Bearer ${suite.authToken}`)
      .send({ make: 'Fiat', model: 'Panda', year: 2020, plate: 'B–55555' })
      .expect(201);
    const row = await suite.prisma.vehicle.findFirstOrThrow({
      where: { id: res.body.id as string },
      select: { plate_normalized: true, plate_search_key: true },
    });
    expect(row).toEqual({
      plate_normalized: 'B55555',
      plate_search_key: 'b55555',
    });
  });
});
