import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  callSoapOperation,
  linkScannerUser,
  mapScannerStorage,
  seedScannerIntegration,
  type SeededScanner,
} from './helpers/scanner-fixtures.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const asList = <T>(value: T | T[] | undefined): T[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

type Depths = [string | null, string | null, string | null, string | null];

const wheelFields = (depth: string | null, damages: string[] = []) =>
  (depth === null
    ? '<ProfileDepth/>'
    : `<ProfileDepth>${depth}</ProfileDepth>`) +
  `<Damages>${damages.map((d) => `<string>${d}</string>`).join('')}</Damages>`;

/** The four `TireCondition` elements as request fields: key = element name, value = its inner XML. */
const conditionFields = (depths: Depths, damagesFl: string[] = ['Cut']) => ({
  FrontLeft: wheelFields(depths[0], damagesFl),
  FrontRight: wheelFields(depths[1]),
  BackLeft: wheelFields(depths[2]),
  BackRight: wheelFields(depths[3]),
});

type Spec = {
  brand?: string;
  model?: string;
  dimension?: string;
  rim?: string;
  dots?: [string, string, string, string];
  /** Tyre data of the back axle where it differs from the front. */
  back?: { brand?: string; model?: string; dimension?: string };
};

/** `Front` / `Back` of `RecordWheelSetSpecificationForDepotOrder`; the back axle repeats the front by default. */
function specFields(spec: Spec): Record<string, string> {
  const axle = (tyre: Spec, left?: string, right?: string) =>
    (left === undefined ? '' : `<Left><DOT>${left}</DOT></Left>`) +
    (right === undefined ? '' : `<Right><DOT>${right}</DOT></Right>`) +
    `<TireSpecifications>${tyre.dimension ?? ''}` +
    (tyre.brand ? `<Manufacturer>${tyre.brand}</Manufacturer>` : '') +
    (tyre.model ? `<Model>${tyre.model}</Model>` : '') +
    `</TireSpecifications>` +
    `<RimSpecifications>${spec.rim ? `<Type>${spec.rim}</Type>` : ''}</RimSpecifications>`;
  return {
    Front: axle(spec, spec.dots?.[0], spec.dots?.[1]),
    Back: axle({ ...spec, ...spec.back }, spec.dots?.[2], spec.dots?.[3]),
  };
}

const DIMENSION_205_55_16 =
  '<Width>205</Width><WidthHeightRatio>55</WidthHeightRatio><Diameter>16</Diameter>' +
  '<LoadCapacity>91</LoadCapacity><SpeedIndex>V</SpeedIndex>';
const DIMENSION_225_50_17 =
  '<Width>225</Width><WidthHeightRatio>50</WidthHeightRatio><Diameter>17</Diameter>';

describe('autoscan depot orders (e2e, AUT-1200)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let mainSiteId: string;
  let adminToken: string;
  let admin: SeededScanner & { userId: string };
  let mechanic: SeededScanner & { userId: string };
  let disabled: SeededScanner & { userId: string };
  const loc: Record<string, string> = {};
  let customerId: string;
  let vehicleId: string;
  let plate: string;

  const tp = () => createTenantAwarePrisma(prisma, tenant.tenantId);

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    tenant = await createTestTenant(prisma, 'autoscan-depot');
    mainSiteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    adminToken = createTestAuthToken(app.get(AuthService), tenant);
    for (const [code, type] of [
      ['T-1', 'customer_storage'],
      ['T-2', 'customer_storage'],
      ['T-3', 'customer_storage'],
      ['RACK', 'customer_storage'],
      ['W-1', 'warehouse'],
      ['B-1', 'bin'],
    ] as const) {
      const row = await tp().storageLocation.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: mainSiteId,
          code,
          name: `Rack ${code}`,
          type,
        },
      });
      loc[code] = row.id;
    }
    const customer = await tp().customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Erika',
        last_name: 'Reifenhold',
        type: 'PRIVATE',
      },
    });
    customerId = customer.id;
    plate = `W-${randomUUID().slice(0, 5).toUpperCase()}`;
    vehicleId = (await vehicleOf(customerId, plate)).id;
    await tp().tyreStorageSettings.create({
      data: { tenant_id: tenant.tenantId, tyre_qr_scan_enabled: false },
    });
    admin = await seed(['DEPOT_ORDER'], 'ADMIN');
    mechanic = await seed(['DEPOT_ORDER'], 'TECH');
    disabled = await seed(['ARTICLE_STORAGE_INFO'], 'ADMIN');
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app, prisma);
  });

  const vehicleOf = (owner: string, licence: string) =>
    tp().vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        vin: `VIN-${randomUUID()}`,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        plate: licence,
        plate_normalized: licence.replace(/[-\s.]/g, '').toUpperCase(),
        customer_id: owner,
      },
    });

  async function seed(modules: string[], role: 'ADMIN' | 'TECH') {
    const scanner = await seedScannerIntegration(prisma, tenant, {
      modules,
      name: `AS-4b ${role}`,
    });
    await mapScannerStorage(prisma, tenant, scanner, {
      storageCode: 'TYRES',
      siteId: mainSiteId,
    });
    const userId = await linkScannerUser(prisma, tenant, scanner, {
      role,
      siteId: mainSiteId,
    });
    return { ...scanner, userId };
  }

  const call = (
    s: SeededScanner & { userId: string },
    operation: string,
    fields: Record<string, string>,
  ) =>
    callSoapOperation(app, s, operation, {
      UserId: s.userId,
      StorageLocation: 'TYRES',
      ...fields,
    });

  /** A set through the web API, so its events and numbers are the real ones. */
  async function createSet(body: Record<string, unknown>) {
    const res = await request(app.getHttpServer())
      .post('/api/tyre-sets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        customerId,
        label: 'Winter 18"',
        season: 'WINTER',
        ...body,
      })
      .expect(201);
    return res.body as { id: string; number: string };
  }

  const setRow = (id: string) =>
    tp().tyreSet.findFirstOrThrow({ where: { id } });

  const eventTypes = async (id: string) =>
    (
      await tp().tyreSetEvent.findMany({
        where: { tyre_set_id: id },
        orderBy: { createdAt: 'asc' },
      })
    ).map((e) => e.event_type);

  const assign = (id: string, code: string, force?: boolean) =>
    call(admin, 'AssignStorageToDepotOrder', {
      Id: id,
      StorageCode: code,
      ...(force ? { Force: 'true' } : {}),
    });

  const order = (result: Record<string, any>) =>
    result['DepotOrder'] as Record<string, any>;

  it('1: a licence plate returns the vehicle sets with the stored related set', async () => {
    const stored = await createSet({ vehicleId, locationId: loc['T-1'] });
    const fresh = await createSet({ vehicleId });

    const result = await call(admin, 'GetDepotOrders', {
      Filter: plate.toLowerCase().replace('-', ' '),
    });

    expect(result['StatusCode']).toBe('0');
    const orders = asList<Record<string, any>>(
      result['DepotOrders']?.DepotOrder,
    );
    expect(orders.map((o) => o['Id']).sort()).toEqual(
      [stored.id, fresh.id].sort(),
    );
    const newOrder = orders.find((o) => o['Id'] === fresh.id)!;
    expect(newOrder).toMatchObject({
      Number: fresh.number,
      Customer: { Name: 'Erika Reifenhold' },
      Vehicle: { LicensePlate: plate, Model: 'VW Golf' },
      AllowRemoveFromStorage: 'false',
      StoredRelatedDepotOrder: { Id: stored.id, StorageCode: 'T-1' },
    });
    const storedOrder = orders.find((o) => o['Id'] === stored.id)!;
    expect(storedOrder).toMatchObject({
      StorageCode: 'T-1',
      AllowRemoveFromStorage: 'true',
    });
    expect(storedOrder['StoredRelatedDepotOrder']).toBeUndefined();
  });

  it('1b: number, VIN and customer name find the set; a label needs the QR flag', async () => {
    const set = await createSet({ vehicleId });
    const vin = (
      await tp().vehicle.findFirstOrThrow({ where: { id: vehicleId } })
    ).vin!;
    const ids = async (filter: string) =>
      asList<Record<string, any>>(
        (await call(admin, 'GetDepotOrders', { Filter: filter }))['DepotOrders']
          ?.DepotOrder,
      ).map((o) => o['Id']);

    expect(await ids(set.number)).toEqual([set.id]);
    expect(await ids(vin)).toContain(set.id);
    expect(await ids('reifenhold erika')).toContain(set.id);
    // Flag off: the 8-character label code finds nothing, the number still works.
    expect(await ids(set.id.slice(0, 8))).toEqual([]);

    await tp().tyreStorageSettings.updateMany({
      where: { tenant_id: tenant.tenantId },
      data: { tyre_qr_scan_enabled: true },
    });
    try {
      expect(await ids(set.id.slice(0, 8))).toEqual([set.id]);
      expect(await ids(`https://example.test/t/${set.id}`)).toEqual([set.id]);
      expect(await ids(set.number)).toEqual([set.id]);
    } finally {
      await tp().tyreStorageSettings.updateMany({
        where: { tenant_id: tenant.tenantId },
        data: { tyre_qr_scan_enabled: false },
      });
    }
  });

  it('2: a NEW set assigned to bin T-3 is checked in and an event exists', async () => {
    const set = await createSet({ vehicleId: undefined });

    const result = await assign(set.id, 'T-3');

    expect(result['StatusCode']).toBe('0');
    const row = await setRow(set.id);
    expect(row).toMatchObject({
      status: 'IN_STORAGE',
      location_id: loc['T-3'],
    });
    expect(await eventTypes(set.id)).toEqual(['CHECK_IN']);
  });

  it('3: a parts bin is not a tyre rack: assigning to it is type 4 and the set stays unchanged (AUT-2662)', async () => {
    const other = await createSet({ locationId: loc['T-2'] });

    const refused = await assign(other.id, 'B-1');
    expect(refused['StatusCode']).toBe('A40601');
    expect(refused['DisplayMessage']).not.toBe('');
    expect(await setRow(other.id)).toMatchObject({
      status: 'IN_STORAGE',
      location_id: loc['T-2'],
    });
    expect(await eventTypes(other.id)).toEqual(['CHECK_IN']);

    const moved = await assign(other.id, 'T-3');
    expect(moved['StatusCode']).toBe('0');
    expect(await eventTypes(other.id)).toEqual(['CHECK_IN', 'MOVED']);
  });

  it('3b: an unknown rack is type 4 and a missing code is type 1', async () => {
    const set = await createSet({});
    expect((await assign(set.id, 'NOPE'))['StatusCode']).toBe('A40601');
    expect((await assign(set.id, 'W-1'))['StatusCode']).toBe('A40601');
    expect(
      (await call(admin, 'AssignStorageToDepotOrder', { Id: set.id }))[
        'StatusCode'
      ],
    ).toBe('A10601');
  });

  it('3c: check-out sets ON_VEHICLE, also without a vehicle; a customer storage rack takes several sets', async () => {
    const withoutVehicle = await createSet({ locationId: loc['RACK'] });
    const second = await createSet({});
    expect((await assign(second.id, 'RACK'))['StatusCode']).toBe('0');

    const removed = await call(admin, 'RemoveDepotOrderFromStorage', {
      Id: withoutVehicle.id,
    });

    expect(removed['StatusCode']).toBe('0');
    expect(await setRow(withoutVehicle.id)).toMatchObject({
      status: 'ON_VEHICLE',
      location_id: null,
    });
    expect(await eventTypes(withoutVehicle.id)).toEqual([
      'CHECK_IN',
      'CHECK_OUT',
    ]);
    const again = await call(admin, 'RemoveDepotOrderFromStorage', {
      Id: withoutVehicle.id,
    });
    expect(again['StatusCode']).toBe('A20601');
  });

  it('GetDepotOrderStorageInfo lists the sets of a rack', async () => {
    await createSet({ locationId: loc['T-3'] });
    const result = await call(admin, 'GetDepotOrderStorageInfo', {
      Code: 'T-3',
    });

    expect(result['StatusCode']).toBe('0');
    const info = result['DepotOrderStorageInfo'] as Record<string, any>;
    expect(info).toMatchObject({ Code: 'T-3', Name: 'Rack T-3' });
    expect(
      asList<Record<string, any>>(
        info['LineItems']?.DepotOrderStorageInfoLineItem,
      ).map((l) => l['DepotOrder'].StorageCode),
    ).toEqual(expect.arrayContaining(['T-3']));
    const unknown = await call(admin, 'GetDepotOrderStorageInfo', {
      Code: 'NOPE',
    });
    expect(unknown['StatusCode']).toBe('A40601');
  });

  describe('conditions', () => {
    let setId: string;
    const NOTE = 'Scratch on rim';

    beforeAll(async () => {
      setId = (await createSet({ vehicleId, locationId: loc['T-1'] })).id;
    });

    const record = (
      depths: Depths,
      who: SeededScanner & { userId: string } = admin,
      id = setId,
    ) =>
      call(who, 'RecordTireConditionsForDepotOrder', {
        Id: id,
        ...conditionFields(depths),
        AdditionalDamageNotes: NOTE,
      });

    const measurements = (id = setId) =>
      tp().tyreMeasurement.findMany({
        where: { tyre_set_id: id },
        include: { wheels: true },
      });

    it('4: the same conditions sent twice record one measurement', async () => {
      const one = await record(['6.5', '6.0', '5.5', '1.0']);
      const two = await record(['6.5', '6.0', '5.5', '1.0']);

      expect(one['StatusCode']).toBe('0');
      expect(two['StatusCode']).toBe('0');
      const rows = await measurements();
      expect(rows).toHaveLength(1);
      expect(rows[0].source).toBe('SCANNER');
      expect(rows[0].wheels.map((w) => w.position).sort()).toEqual([
        'FL',
        'FR',
        'RL',
        'RR',
      ]);
      const fl = rows[0].wheels.find((w) => w.position === 'FL')!;
      expect(fl.damages).toEqual(['Cut']);
      expect(Number(fl.tread_middle_mm)).toBe(6.5);
      expect(
        (
          await tp().tyreSetEvent.findMany({
            where: { tyre_set_id: setId, event_type: 'INSPECTED' },
          })
        ).map((e) => e.note),
      ).toEqual([NOTE]);
      expect(order(one)).toMatchObject({
        Id: setId,
        Wheels: { AdditionalDamageNotes: NOTE },
      });
      expect(order(one).Wheels.Front.Left.ProfileDepth).toBe('6.50');
    });

    it('anti-criterion: the legal gate evaluates the stored reading from its lowest tread value', async () => {
      const rr = (await measurements())[0].wheels.find(
        (w) => w.position === 'RR',
      )!;

      expect(rr.evaluation).toMatchObject({
        minimumTreadMm: 1,
        state: 'EVALUATED',
        status: 'URGENT',
      });
    });

    it('4c: a correction back to an earlier value (A, B, A) records a new reading', async () => {
      const own = (await createSet({ vehicleId, locationId: loc['T-2'] })).id;
      await record(['6', '6', '6', '1.0'], admin, own);
      await record(['6', '6', '6', '6.0'], admin, own);

      const third = await record(['6', '6', '6', '1.0'], admin, own);

      expect(third['StatusCode']).toBe('0');
      expect(await measurements(own)).toHaveLength(3);
      expect(order(third).Wheels.Back.Right.ProfileDepth).toBe('1.00');
      const again = await record(['6', '6', '6', '1.0'], admin, own);
      expect(again['StatusCode']).toBe('0');
      expect(await measurements(own)).toHaveLength(3);
    });

    it('4b: a check-out and check-in in between makes the same reading a new one', async () => {
      await request(app.getHttpServer())
        .post(`/api/tyre-sets/${setId}/check-out`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({})
        .expect(200);
      await request(app.getHttpServer())
        .post(`/api/tyre-sets/${setId}/check-in`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ locationId: loc['T-1'] })
        .expect(200);

      await record(['6.5', '6.0', '5.5', '1.0']);

      expect(await measurements()).toHaveLength(2);
    });

    it('5: a missing ProfileDepth is type 1 and records nothing', async () => {
      const before = (await measurements()).length;

      const result = await record(['6.5', null, '5.5', '5.5']);

      expect(result['StatusCode']).toBe('A10602');
      expect(result['DisplayMessage']).not.toBe('');
      expect((await measurements()).length).toBe(before);
    });

    it('a set without a vehicle is type 2', async () => {
      const bare = await createSet({ locationId: loc['T-2'] });

      const result = await record(['6', '6', '6', '6'], admin, bare.id);

      expect(result['StatusCode']).toBe('A20603');
      expect(await measurements(bare.id)).toHaveLength(0);
    });

    it('7: a mechanic records conditions; a check-out without tyre.set.check_out is type 3', async () => {
      const mine = await createSet({ vehicleId, locationId: loc['T-2'] });

      const ok = await record(['5', '5', '5', '5'], mechanic, mine.id);

      expect(ok['StatusCode']).toBe('0');
      expect(await measurements(mine.id)).toHaveLength(1);
      const denied = await call(mechanic, 'RemoveDepotOrderFromStorage', {
        Id: mine.id,
      });
      expect(denied['StatusCode']).toBe('A30904');
      expect((await setRow(mine.id)).status).toBe('IN_STORAGE');
    });
  });

  describe('specification', () => {
    const specify = (id: string, spec: Spec) =>
      call(admin, 'RecordWheelSetSpecificationForDepotOrder', {
        Id: id,
        ...specFields(spec),
      });

    it('6: an invalid DOT is type 1 and nothing changes', async () => {
      const set = await createSet({
        vehicleId,
        brand: 'Old',
        locationId: loc['T-2'],
      });

      const result = await specify(set.id, {
        brand: 'New',
        dots: ['not-a-dot', '2319', '2319', '2319'],
      });

      expect(result['StatusCode']).toBe('A10603');
      expect(result['DisplayMessage']).not.toBe('');
      const row = await setRow(set.id);
      expect(row.brand).toBe('Old');
      expect(row.dot_codes).toEqual([]);
      expect(
        await tp().tyreMeasurement.count({ where: { tyre_set_id: set.id } }),
      ).toBe(0);
    });

    it('shows the DOT of a specification update even when a measurement carries an older one', async () => {
      const set = await createSet({
        vehicleId,
        locationId: loc['T-2'],
        dotCodes: ['2319', '2319', '2319', '2319'],
      });
      await call(admin, 'RecordTireConditionsForDepotOrder', {
        Id: set.id,
        ...conditionFields(['6', '6', '6', '6']),
      });

      const result = await specify(set.id, {
        dots: ['2420', '2319', '2319', '2319'],
      });

      expect(result['StatusCode']).toBe('0');
      expect(order(result).Wheels.Front.Left.DOT).toBe('2420');
      const listed = await call(admin, 'GetDepotOrders', {
        Filter: set.number,
      });
      expect(
        asList<Record<string, any>>(listed['DepotOrders'].DepotOrder)[0].Wheels
          .Front.Left.DOT,
      ).toBe('2420');
    });

    it('AUT-4181: keeps both axles when the scanner sends a staggered set back', async () => {
      const set = await createSet({
        vehicleId,
        locationId: loc['T-2'],
        brand: 'Continental · Michelin',
        dimension: '205/55 R16 · 225/50 R17',
        dotCodes: ['2319', '2319', '2319', '2319'],
      });
      const read = await call(admin, 'GetDepotOrders', { Filter: set.number });
      const before = asList<Record<string, any>>(
        read['DepotOrders'].DepotOrder,
      )[0].Wheels;
      expect(before.AllowDivergentAxleSpecifications).toBe('true');
      expect(before.Back.TireSpecifications).toMatchObject({
        Manufacturer: 'Michelin',
        Width: '225',
      });

      const result = await specify(set.id, {
        brand: 'Continental',
        dimension:
          '<Width>205</Width><WidthHeightRatio>55</WidthHeightRatio><Diameter>16</Diameter>',
        back: { brand: 'Michelin', dimension: DIMENSION_225_50_17 },
        dots: ['2420', '2319', '2319', '2319'],
      });

      expect(result['StatusCode']).toBe('0');
      expect(await setRow(set.id)).toMatchObject({
        brand: 'Continental · Michelin',
        dimension: '205/55 R16 · 225/50 R17',
        dot_codes: ['2420', '2319', '2319', '2319'],
      });
      const wheels = order(result).Wheels;
      expect(wheels.Front.TireSpecifications).toMatchObject({
        Manufacturer: 'Continental',
        Width: '205',
      });
      expect(wheels.Back.TireSpecifications).toMatchObject({
        Manufacturer: 'Michelin',
        Width: '225',
      });
    });

    it('records brand, model, dimension, rim type and DOT codes in FL, FR, RL, RR order without a measurement', async () => {
      const set = await createSet({ vehicleId, locationId: loc['T-2'] });

      const result = await specify(set.id, {
        brand: 'Michelin',
        model: 'Alpin 6',
        dimension: DIMENSION_205_55_16,
        rim: 'alloy',
        dots: ['DOT XXXX 2319', '2319', '2419', '2420'],
      });

      expect(result['StatusCode']).toBe('0');
      const row = await setRow(set.id);
      expect(row).toMatchObject({
        brand: 'Michelin',
        model: 'Alpin 6',
        dimension: '205/55 R16 91V',
        rim_type: 'ALLOY',
        dot_codes: ['DOT XXXX 2319', '2319', '2419', '2420'],
      });
      expect(
        await tp().tyreMeasurement.count({ where: { tyre_set_id: set.id } }),
      ).toBe(0);
      const wheels = order(result).Wheels;
      expect(wheels.Front.TireSpecifications).toMatchObject({
        Width: '205',
        WidthHeightRatio: '55',
        Diameter: '16',
        LoadCapacity: '91',
        SpeedIndex: 'V',
        Manufacturer: 'Michelin',
      });
      expect(wheels.Back.Right.DOT).toBe('2420');
      expect(wheels.Front.RimSpecifications.Type).toBe('Alloy');
    });
  });

  it('module flag: with DEPOT_ORDER off every depot operation is type 3', async () => {
    const read = await call(disabled, 'GetDepotOrders', { Filter: plate });
    expect(read['StatusCode']).toBe('A30903');
    const write = await call(disabled, 'RemoveDepotOrderFromStorage', {
      Id: randomUUID(),
    });
    expect(write['StatusCode']).toBe('A30903');
  });

  it('answers an unknown set id with type 4', async () => {
    const result = await call(admin, 'RemoveDepotOrderFromStorage', {
      Id: randomUUID(),
    });
    expect(result['StatusCode']).toBe('A40601');
  });
});
