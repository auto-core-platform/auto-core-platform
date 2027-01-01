import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { siteDay } from '../src/common/i18n/vienna-date-time.js';
import { DashboardRealtimeService } from '../src/dashboard-realtime/dashboard-realtime.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { assertSetMatchesEventLedger } from '../src/tyre-storage/tyre-set-event.helpers.js';
import { evaluateTyreWheel } from '../src/tyre-measurement/tyre-evaluation.js';
import { TyreStorageClock } from '../src/tyre-storage/tyre-storage.clock.js';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { TyreStorageService } from '../src/tyre-storage/tyre-storage.service.js';
import { normalizePlate } from '../src/vehicle/vehicle-plate.util.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { countDbStatements } from './helpers/db-statement-counter.js';
import { sendWhileWorkHoldsTask } from './helpers/workshop-lock-order.js';
import { teardownTestApp } from './test-lifecycle.js';
import { testTyreSetNumber } from './tyre-set-number-fixture.js';

const FEE_LINE_MIGRATION =
  'prisma/migrations/20261228100000_aut4159_tyre_storage_fee_line/migration.sql';

/** A complete verbal consent; the date is today in any time zone west of the clock. */
function consentedDisposal() {
  return {
    reason: 'Profil unter dem Minimum',
    consentType: 'VERBAL',
    consentDate: new Date().toISOString().slice(0, 10),
    consentTime: '10:30',
    personName: 'Pilot Customer',
    staffName: 'Sam Berater',
  };
}

describe('Tyre storage (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantPrisma: PrismaService;
  let authToken: string;
  let otherAuthToken: string;
  let tenantFixture: Awaited<ReturnType<typeof createTestTenant>>;
  let tenantId: string;
  let userId: string;
  let siteId: string;
  let customerId: string;
  let vehicleId: string;
  let storageLocationId: string;
  let storageLocation2Id: string;
  let storageLocation3Id: string;
  let otherSiteLocationId: string;
  let branchSiteId: string;
  let otherTenantId: string;

  const PLATE_SEARCH_LABELS = ['Winter', 'Summer', 'Spare'].map(
    (variant) => `Plate search ${variant}`,
  );

  /** Vehicle written straight through Prisma, so plate_normalized is filled like every plate write path does. */
  async function createPlateSearchVehicle(
    plate: string,
    vin?: string,
  ): Promise<string> {
    const vehicle = await tenantPrisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2018,
        plate,
        plate_normalized: normalizePlate(plate),
        vin,
        inventory_role: 'CUSTOMER',
      },
    });
    return vehicle.id;
  }

  function createPlateSearchSet(
    searchVehicleId: string,
    setSiteId: string,
    label: string,
  ) {
    return tenantPrisma.tyreSet.create({
      data: {
        number: testTyreSetNumber(),
        tenant_id: tenantId,
        customer_id: customerId,
        vehicle_id: searchVehicleId,
        site_id: setSiteId,
        location_id:
          setSiteId === branchSiteId ? otherSiteLocationId : storageLocationId,
        label,
        season: 'WINTER',
        status: 'IN_STORAGE',
      },
    });
  }

  it('AUT-4181: keeps both axles searchable and stores an off-season wheel only when confirmed', async () => {
    const staggeredVehicleId = await createPlateSearchVehicle('W-4181MB');
    const wheels = ['FL', 'FR', 'RL', 'RR'].map((position) => ({
      position,
      treadMiddleMm: 6,
      season: position === 'RL' ? 'SUMMER' : 'WINTER',
      brand: position.startsWith('R') ? 'Michelin' : 'Conti',
      size: position.startsWith('R') ? '225/50 R17' : '205/55 R16',
    }));
    const body = {
      customerId,
      vehicleId: staggeredVehicleId,
      locationId: storageLocationId,
      label: 'Staggered winter set',
      season: 'WINTER',
      wheels,
    };
    const post = (payload: object) =>
      request(app.getHttpServer())
        .post('/api/tyre-sets')
        .set('Authorization', `Bearer ${authToken}`)
        .send(payload);

    const refused = await post(body).expect(422);
    expect(refused.body.code).toBe('TYRE_WHEEL_SEASON_MISMATCH');

    const stored = await post({ ...body, confirmSeasonMismatch: true }).expect(
      201,
    );
    expect(stored.body).toMatchObject({
      brand: 'Conti · Michelin',
      dimension: '205/55 R16 · 225/50 R17',
    });

    for (const search of ['225/50', 'Michelin']) {
      const res = await request(app.getHttpServer())
        .get('/api/tyre-sets')
        .query({ search, pageSize: 100 })
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(res.body.data.map((row: { id: string }) => row.id)).toContain(
        stored.body.id,
      );
    }
  });

  async function labelsForVehicleSearch(
    vehicleSearch: string,
  ): Promise<string[]> {
    const res = await request(app.getHttpServer())
      .get('/api/tyre-sets')
      .query({ vehicleSearch, pageSize: 100 })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    return res.body.data.map((row: { label: string }) => row.label);
  }

  beforeAll(async () => {
    app = await createE2eApp();

    const basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'tyre-storage');
    tenantFixture = tenant;
    tenantId = tenant.tenantId;
    tenantPrisma = createTenantAwarePrisma(basePrisma, tenantId);
    authToken = createTestAuthToken(app.get(AuthService), tenant);

    const otherTenant = await createTestTenant(basePrisma, 'tyre-storage-b');
    otherTenantId = otherTenant.tenantId;
    otherAuthToken = createTestAuthToken(app.get(AuthService), otherTenant);

    prisma = basePrisma;
    userId = (
      await basePrisma.user.findUniqueOrThrow({
        where: { firebaseUid: tenant.firebaseUid },
        select: { id: true },
      })
    ).id;

    const site = await tenantPrisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId, code: 'MAIN' },
    });
    siteId = site.id;

    const customer = await tenantPrisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Pilot',
        last_name: 'Customer',
        email: `pilot-${tenantId}@example.com`,
        type: 'PRIVATE',
        phone: '+43123456789',
      },
    });
    customerId = customer.id;

    const vehicle = await tenantPrisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        make: 'VW',
        model: 'Golf',
        year: 2020,
        plate: 'W-TEST-1',
        inventory_role: 'CUSTOMER',
      },
    });
    vehicleId = vehicle.id;

    const location = await tenantPrisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: 'TYRE-RACK',
        name: 'Tyre rack',
        type: 'customer_storage',
      },
    });
    storageLocationId = location.id;

    storageLocation2Id = (
      await tenantPrisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          code: 'TYRE-RACK-2',
          name: 'Tyre rack 2',
          type: 'customer_storage',
        },
      })
    ).id;

    storageLocation3Id = (
      await tenantPrisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          code: 'TYRE-RACK-3',
          name: 'Tyre rack 3',
          type: 'customer_storage',
        },
      })
    ).id;

    const secondSite = await tenantPrisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: (
          await tenantPrisma.legalEntity.findFirstOrThrow({
            where: { tenant_id: tenantId },
          })
        ).id,
        code: 'BRANCH',
        name: 'Branch site',
        is_active: true,
      },
    });
    branchSiteId = secondSite.id;
    otherSiteLocationId = (
      await tenantPrisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: secondSite.id,
          code: 'OTHER-RACK',
          name: 'Other rack',
          type: 'customer_storage',
        },
      })
    ).id;

    const plateSearchVehicle = await createPlateSearchVehicle(
      'W-471-TS',
      'TESTVIN90001',
    );
    for (const label of PLATE_SEARCH_LABELS) {
      await createPlateSearchSet(plateSearchVehicle, siteId, label);
    }
    // Same normalised plate on a site the caller does not view, and an unrelated plate.
    await createPlateSearchSet(
      await createPlateSearchVehicle('W 471 TS'),
      branchSiteId,
      'Plate search twin',
    );
    await createPlateSearchSet(
      await createPlateSearchVehicle('X-999-ZZ'),
      siteId,
      'Plate search other',
    );
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenantId);
    await teardownTestApp(app);
  });

  it('AUT-1135: settings carry tyre flags and prepare lead time with validation and role gate', async () => {
    const base = {
      summerSwapMonth: 3,
      summerSwapDay: 1,
      winterSwapMonth: 10,
      winterSwapDay: 1,
      dueForSwapDays: 30,
    };
    const put = (body: Record<string, unknown>) =>
      request(app.getHttpServer())
        .put('/api/tyre-sets/settings')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ ...base, ...body });

    const saved = await put({
      tyreQrScanEnabled: true,
      tyrePrepareListEnabled: true,
      tyreStorageReceiptEnabled: true,
      prepareLeadWorkingDays: 3,
    }).expect(200);
    expect(saved.body).toMatchObject({
      tyreQrScanEnabled: true,
      tyrePrepareListEnabled: true,
      tyreStorageReceiptEnabled: true,
      prepareLeadWorkingDays: 3,
    });
    const read = await request(app.getHttpServer())
      .get('/api/tyre-sets/settings')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(read.body.prepareLeadWorkingDays).toBe(3);

    const kept = await put({}).expect(200);
    expect(kept.body).toMatchObject({
      tyreQrScanEnabled: true,
      prepareLeadWorkingDays: 3,
    });

    const badDay = await put({ summerSwapMonth: 2, summerSwapDay: 31 }).expect(
      422,
    );
    expect(badDay.body.code).toBe('TYRE_SWAP_DAY_INVALID');
    await put({ prepareLeadWorkingDays: 0 }).expect(400);
    await put({ prepareLeadWorkingDays: 11 }).expect(400);

    await tenantPrisma.tenantMember.updateMany({
      where: { tenant_id: tenantId, user_id: userId },
      data: { role: 'TECH' },
    });
    try {
      await put({ prepareLeadWorkingDays: 3 }).expect(403);
    } finally {
      await tenantPrisma.tenantMember.updateMany({
        where: { tenant_id: tenantId, user_id: userId },
        data: { role: 'ADMIN' },
      });
      await tenantPrisma.tyreStorageSettings.deleteMany({
        where: { tenant_id: tenantId },
      });
    }
  });

  it('AUT-1132: new settings rows default all tyre flags off and lead time 1; session reads them', async () => {
    const missing = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(missing.body).toMatchObject({
      tyreQrScanEnabled: false,
      tyrePrepareListEnabled: false,
      tyreStorageReceiptEnabled: false,
    });

    const row = await tenantPrisma.tyreStorageSettings.create({
      data: { tenant_id: tenantId },
    });
    expect(row).toMatchObject({
      tyre_qr_scan_enabled: false,
      tyre_prepare_list_enabled: false,
      tyre_storage_receipt_enabled: false,
      prepare_lead_working_days: 1,
    });

    await tenantPrisma.tyreStorageSettings.update({
      where: { id: row.id },
      data: { tyre_qr_scan_enabled: true },
    });
    const enabled = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(enabled.body).toMatchObject({
      tyreQrScanEnabled: true,
      tyrePrepareListEnabled: false,
      tyreStorageReceiptEnabled: false,
    });

    for (const invalid of [0, 11]) {
      await expect(
        tenantPrisma.tyreStorageSettings.update({
          where: { id: row.id },
          data: { prepare_lead_working_days: invalid },
        }),
      ).rejects.toThrow();
    }
    await tenantPrisma.tyreStorageSettings.delete({ where: { id: row.id } });
  });

  it('creates a set, records events, and keeps state aligned with the ledger', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/tyre-sets')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId,
        locationId: storageLocationId,
        label: 'Winter 18"',
        season: 'WINTER',
        binLabel: 'R3-F2-07',
      })
      .expect(201);

    const setId = createRes.body.id;
    expect(createRes.body.status).toBe('IN_STORAGE');

    await request(app.getHttpServer())
      .post(`/api/tyre-sets/${setId}/check-out`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({})
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/tyre-sets/${setId}/check-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ locationId: storageLocationId })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/tyre-sets/${setId}/check-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ locationId: storageLocationId })
      .expect(409);

    const detail = await tenantPrisma.tyreSet.findFirstOrThrow({
      where: { id: setId, tenant_id: tenantId },
    });
    const events = await tenantPrisma.tyreSetEvent.findMany({
      where: { tenant_id: tenantId, tyre_set_id: setId },
      orderBy: { occurred_at: 'asc' },
    });
    assertSetMatchesEventLedger(detail, events);
  });

  it('creates a new tyre set without location as NEW, excludes from due list, and supports check-in', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/tyre-sets')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId,
        label: 'Brand New Summer',
        season: 'SUMMER',
      })
      .expect(201);

    const setId = createRes.body.id;
    expect(createRes.body.status).toBe('NEW');
    expect(createRes.body.locationId).toBeNull();
    expect(createRes.body.storedSince).toBeNull();

    const dueRes = await request(app.getHttpServer())
      .get('/api/tyre-sets/due-for-swap')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(
      dueRes.body.data.some((row: { id: string }) => row.id === setId),
    ).toBe(false);

    const checkInRes = await request(app.getHttpServer())
      .post(`/api/tyre-sets/${setId}/check-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ locationId: storageLocationId })
      .expect(200);
    expect(checkInRes.body.status).toBe('IN_STORAGE');
    expect(checkInRes.body.locationId).toBe(storageLocationId);

    const checkOutRes = await request(app.getHttpServer())
      .post(`/api/tyre-sets/${setId}/check-out`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({})
      .expect(200);
    expect(checkOutRes.body.status).toBe('ON_VEHICLE');
    expect(checkOutRes.body.locationId).toBeNull();
  });

  it('AUT-4164: rim type stays null until someone says, then follows edit and check-in', async () => {
    const server = app.getHttpServer();
    const auth = `Bearer ${authToken}`;
    const created = await request(server)
      .post('/api/tyre-sets')
      .set('Authorization', auth)
      .send({ customerId, vehicleId, label: 'Rim set', season: 'WINTER' })
      .expect(201);
    expect(created.body.rimType).toBeNull();
    const path = `/api/tyre-sets/${created.body.id}`;

    const checkedIn = await request(server)
      .post(`${path}/check-in`)
      .set('Authorization', auth)
      .send({ locationId: storageLocationId, rimType: 'ALLOY' })
      .expect(200);
    expect(checkedIn.body.rimType).toBe('ALLOY');

    const edited = await request(server)
      .patch(path)
      .set('Authorization', auth)
      .send({ rimType: 'NONE' })
      .expect(200);
    expect(edited.body.rimType).toBe('NONE');

    await request(server)
      .patch(path)
      .set('Authorization', auth)
      .send({ rimType: 'CHROME' })
      .expect(400);
  });

  it('AUT-4187: the second save into a bin is asked, spellings match, the move suggestion skips the own bin', async () => {
    const server = app.getHttpServer();
    const create = (binLabel: string, extra: Record<string, unknown> = {}) =>
      request(server)
        .post('/api/tyre-sets')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          customerId,
          vehicleId,
          locationId: storageLocation3Id,
          label: `Bin ${binLabel}`,
          season: 'WINTER',
          binLabel,
          ...extra,
        });

    const results = await Promise.all([create('Z-01'), create('Z-1')]);
    expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
    const stored = results.find((res) => res.status === 201)!.body;
    const refused = results.find((res) => res.status === 409)!.body;
    expect(refused.code).toBe('TYRE_BIN_OCCUPIED');
    expect(refused.params).toMatchObject({
      occupant: 'Pilot Customer',
      freeBin: expect.stringMatching(/^Z-0?2$/),
    });

    await create('z-01').expect(409);
    await create('z-01', { confirmOccupiedBin: true }).expect(201);
    const other = (await create('Z-02').expect(201)).body;

    const move = (body: Record<string, unknown>) =>
      request(server)
        .post(`/api/tyre-sets/${other.id}/move`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ locationId: storageLocation3Id, ...body });
    // The moved set still lies in Z-02, so that bin is not offered as free.
    expect((await move({ binLabel: 'Z-1' }).expect(409)).body).toMatchObject({
      code: 'TYRE_BIN_OCCUPIED',
      params: { freeBin: expect.stringMatching(/^Z-0?3$/) },
    });
    expect((await move({ binLabel: 'z-2' }).expect(422)).body.code).toBe(
      'TYRE_MOVE_DESTINATION_SAME',
    );
    await move({ binLabel: 'Z-1', confirmOccupiedBin: true }).expect(200);

    const occupancy = await request(server)
      .get('/api/tyre-sets/bin-occupancy')
      .query({ locationId: storageLocation3Id, movingSetId: stored.id })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(occupancy.body.suggestedBinLabel).not.toMatch(/^Z-0?1$/);
  });

  it('rejects storage locations from another site', async () => {
    await request(app.getHttpServer())
      .post('/api/tyre-sets')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        locationId: otherSiteLocationId,
        label: 'Summer set',
        season: 'SUMMER',
      })
      .expect(422);
  });

  it('AUT-2662: rejects non-tyre-storage locations on create, check-in and move with TYRE_LOCATION_TYPE_INVALID', async () => {
    const bin = await tenantPrisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: 'PARTS-BIN-2662',
        name: 'Parts bin',
        type: 'bin',
      },
    });
    const server = app.getHttpServer();
    const auth = { Authorization: `Bearer ${authToken}` };

    const createRes = await request(server)
      .post('/api/tyre-sets')
      .set(auth)
      .send({
        customerId,
        locationId: bin.id,
        label: 'Bin create',
        season: 'SUMMER',
      })
      .expect(422);
    expect(createRes.body.code).toBe('TYRE_LOCATION_TYPE_INVALID');

    const created = await request(server)
      .post('/api/tyre-sets')
      .set(auth)
      .send({ customerId, label: 'Bin check-in', season: 'SUMMER' })
      .expect(201);
    const setId = created.body.id;

    const checkInRes = await request(server)
      .post(`/api/tyre-sets/${setId}/check-in`)
      .set(auth)
      .send({ locationId: bin.id })
      .expect(422);
    expect(checkInRes.body.code).toBe('TYRE_LOCATION_TYPE_INVALID');
    const unchanged = await request(server)
      .get(`/api/tyre-sets/${setId}`)
      .set(auth)
      .expect(200);
    expect(unchanged.body.status).toBe('NEW');
    expect(unchanged.body.locationId).toBeNull();

    await request(server)
      .post(`/api/tyre-sets/${setId}/check-in`)
      .set(auth)
      .send({ locationId: storageLocationId })
      .expect(200);
    const moveRes = await request(server)
      .post(`/api/tyre-sets/${setId}/move`)
      .set(auth)
      .send({ locationId: bin.id })
      .expect(422);
    expect(moveRes.body.code).toBe('TYRE_LOCATION_TYPE_INVALID');
    const afterMove = await request(server)
      .get(`/api/tyre-sets/${setId}`)
      .set(auth)
      .expect(200);
    expect(afterMove.body.status).toBe('IN_STORAGE');
    expect(afterMove.body.locationId).toBe(storageLocationId);
  });

  it('hides sets from other tenants', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/tyre-sets')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        locationId: storageLocationId,
        label: 'Hidden set',
        season: 'ALL_SEASON',
      })
      .expect(201);

    await request(app.getHttpServer())
      .get(`/api/tyre-sets/${createRes.body.id}`)
      .set('Authorization', `Bearer ${otherAuthToken}`)
      .expect(404);
  });

  async function seedDueSet(label: string, plannedSwapOn: string) {
    return tenantPrisma.tyreSet.create({
      data: {
        number: testTyreSetNumber(),
        tenant_id: tenantId,
        customer_id: customerId,
        site_id: siteId,
        location_id: storageLocationId,
        label,
        season: 'WINTER',
        status: 'IN_STORAGE',
        planned_swap_on: new Date(plannedSwapOn),
      },
    });
  }

  async function dueIds(): Promise<string[]> {
    const res = await request(app.getHttpServer())
      .get('/api/tyre-sets/due-for-swap')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    return res.body.data.map((row: { id: string }) => row.id);
  }

  it('lists due-for-swap with clock override around season boundaries', async () => {
    const clock = app.get(TyreStorageClock);
    const dueSet = await seedDueSet('Due winter', '2026-03-01T00:00:00.000Z');
    await seedDueSet('Not yet due', '2026-10-01T00:00:00.000Z');

    clock.setOverride(new Date('2026-01-29T12:00:00.000Z'));
    expect(await dueIds()).not.toContain(dueSet.id);

    clock.setOverride(new Date('2026-01-30T12:00:00.000Z'));
    expect(await dueIds()).toContain(dueSet.id);

    clock.setOverride(new Date('2026-03-01T12:00:00.000Z'));
    const onSwapDay = await dueIds();
    expect(onSwapDay).toContain(dueSet.id);
    expect(onSwapDay[0]).toBe(dueSet.id);

    clock.setOverride(new Date('2026-06-01T12:00:00.000Z'));
    expect(await dueIds()).toContain(dueSet.id);

    const res = await request(app.getHttpServer())
      .get('/api/tyre-sets/due-for-swap')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(res.body.data[0].customerPhone).toBeTruthy();

    clock.setOverride(null);
  });

  it('derives planned swap across year rollover when creating with clock override', async () => {
    const clock = app.get(TyreStorageClock);
    clock.setOverride(new Date('2026-12-15T12:00:00.000Z'));

    const createRes = await request(app.getHttpServer())
      .post('/api/tyre-sets')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        locationId: storageLocationId,
        label: 'Summer rollover',
        season: 'SUMMER',
      })
      .expect(201);

    const winterRes = await request(app.getHttpServer())
      .post('/api/tyre-sets')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        locationId: storageLocationId,
        label: 'Winter rollover',
        season: 'WINTER',
      })
      .expect(201);

    clock.setOverride(null);

    expect(createRes.body.plannedSwapOn).toBe('2027-03-01');
    expect(winterRes.body.plannedSwapOn).toBe(
      new Date(Date.UTC(2027, 9, 1)).toISOString().slice(0, 10),
    );
  });

  it('rejects blank label, past swap date and invalid DOT codes on create and update', async () => {
    const base = {
      customerId,
      locationId: storageLocationId,
      season: 'WINTER',
    };
    const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const post = (body: object) =>
      request(app.getHttpServer())
        .post('/api/tyre-sets')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ ...base, ...body });

    const blank = await post({ label: '   ' }).expect(400);
    expect(blank.body.code).toBe('TYRE_SET_LABEL_REQUIRED');
    const past = await post({ label: 'x', plannedSwapOn: twoDaysAgo }).expect(
      400,
    );
    expect(past.body.code).toBe('TYRE_SET_SWAP_DATE_PAST');
    const dot = await post({ label: 'x', dotCodes: ['xx', '9999'] }).expect(
      400,
    );
    expect(dot.body.code).toBe('TYRE_DOT_INVALID_FORMAT');

    const created = await post({ label: '  Trimmed  ' }).expect(201);
    expect(created.body.label).toBe('Trimmed');
    const patch = (body: object) =>
      request(app.getHttpServer())
        .patch(`/api/tyre-sets/${created.body.id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send(body);
    expect((await patch({ label: ' ' }).expect(400)).body.code).toBe(
      'TYRE_SET_LABEL_REQUIRED',
    );
    expect(
      (await patch({ plannedSwapOn: twoDaysAgo }).expect(400)).body.code,
    ).toBe('TYRE_SET_SWAP_DATE_PAST');
    expect((await patch({ dotCodes: ['xx'] }).expect(400)).body.code).toBe(
      'TYRE_DOT_INVALID_FORMAT',
    );
  });

  it('isolates sets by active site', async () => {
    const branchSet = await tenantPrisma.tyreSet.create({
      data: {
        number: testTyreSetNumber(),
        tenant_id: tenantId,
        customer_id: customerId,
        vehicle_id: vehicleId,
        site_id: branchSiteId,
        location_id: otherSiteLocationId,
        label: 'Branch only',
        season: 'WINTER',
        status: 'IN_STORAGE',
        planned_swap_on: new Date('2026-03-01'),
      },
    });

    await request(app.getHttpServer())
      .get(`/api/tyre-sets/${branchSet.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .patch(`/api/tyre-sets/${branchSet.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ label: 'Nope' })
      .expect(404);

    await request(app.getHttpServer())
      .delete(`/api/tyre-sets/${branchSet.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(404);

    for (const path of [
      'check-out',
      'check-in',
      'move',
      'dispose',
      'inspect',
    ]) {
      await request(app.getHttpServer())
        .post(`/api/tyre-sets/${branchSet.id}/${path}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send(
          path === 'check-in' || path === 'move'
            ? { locationId: storageLocationId }
            : path === 'dispose'
              ? consentedDisposal()
              : {},
        )
        .expect(404);
    }

    const list = await request(app.getHttpServer())
      .get('/api/tyre-sets')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(
      list.body.data.some((row: { id: string }) => row.id === branchSet.id),
    ).toBe(false);

    const due = await request(app.getHttpServer())
      .get('/api/tyre-sets/due-for-swap')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(
      due.body.data.some((row: { id: string }) => row.id === branchSet.id),
    ).toBe(false);

    const byVehicle = await request(app.getHttpServer())
      .get(`/api/tyre-sets/by-vehicle/${vehicleId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(
      byVehicle.body.data.some(
        (row: { id: string }) => row.id === branchSet.id,
      ),
    ).toBe(false);
  });

  it('AUT-4189: names matches at other authorized sites only, never of another tenant, and refuses TECH', async () => {
    const label = `Elsewhere ${randomUUID()}`;
    const set = await createPlateSearchSet(vehicleId, branchSiteId, label);
    const elsewhere = (query: object, token = authToken) =>
      request(app.getHttpServer())
        .get('/api/tyre-sets/elsewhere')
        .query(query)
        .set('Authorization', `Bearer ${token}`);

    // No membership on the branch site yet: nothing is told about it.
    await elsewhere({ search: label })
      .expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ total: 0, data: [] }));

    const membership = await tenantPrisma.siteMembership.create({
      data: { tenant_id: tenantId, user_id: userId, site_id: branchSiteId },
    });
    try {
      for (const query of [{ search: label }, { id: set.id }]) {
        const res = await elsewhere(query).expect(200);
        expect(res.body).toMatchObject({
          total: 1,
          data: [{ id: set.id, label, siteName: 'Branch site' }],
        });
      }
      await elsewhere({ search: label }, otherAuthToken)
        .expect(200)
        .expect(({ body }) => expect(body.total).toBe(0));
      await asTech(async () => {
        await elsewhere({ search: label }).expect(403);
      });
    } finally {
      await tenantPrisma.siteMembership.delete({
        where: { id: membership.id },
      });
      await tenantPrisma.tyreSet.delete({ where: { id: set.id } });
    }
  });

  it('lists ON_VEHICLE sets for the Am Fahrzeug filter including legacy RETURNED rows', async () => {
    async function seedStatusSet(
      label: string,
      status: 'ON_VEHICLE' | 'RETURNED',
    ) {
      return tenantPrisma.tyreSet.create({
        data: {
          number: testTyreSetNumber(),
          tenant_id: tenantId,
          customer_id: customerId,
          vehicle_id: vehicleId,
          site_id: siteId,
          label,
          season: 'WINTER',
          status,
        },
      });
    }

    const onVehicle = await seedStatusSet('On vehicle filter', 'ON_VEHICLE');
    const legacy = await seedStatusSet('Legacy returned filter', 'RETURNED');
    const seededIds = new Set([onVehicle.id, legacy.id]);

    async function listIdsFor(status: string): Promise<string[]> {
      const res = await request(app.getHttpServer())
        .get(`/api/tyre-sets?status=${status}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      return res.body.data
        .map((row: { id: string }) => row.id)
        .filter((id: string) => seededIds.has(id));
    }

    expect(await listIdsFor('ON_VEHICLE')).toEqual(
      expect.arrayContaining([onVehicle.id, legacy.id]),
    );
    expect(await listIdsFor('RETURNED')).toEqual([legacy.id]);
  });

  it('rejects concurrent moves with 409', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/tyre-sets')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        locationId: storageLocationId,
        label: 'Move race',
        season: 'ALL_SEASON',
      })
      .expect(201);

    const setId = createRes.body.id;
    // Promise.all does not make the requests overlap: when one move commits before the other reads the set,
    // both are valid moves in a row and both return 200. Hold each move after its read until both have read,
    // so both write against the same state and the compare-and-set lets exactly one win.
    const service = TyreStorageService.prototype as unknown as {
      resolveEventTarget: (...args: unknown[]) => Promise<unknown>;
    };
    const readTarget = service.resolveEventTarget;
    let reads = 0;
    let bothRead!: () => void;
    const bothReadGate = new Promise<void>((resolve) => {
      bothRead = resolve;
    });
    const hold = jest
      .spyOn(service, 'resolveEventTarget')
      .mockImplementation(async function (this: unknown, ...args: unknown[]) {
        const target = await readTarget.apply(this, args);
        reads += 1;
        if (reads === 2) {
          bothRead();
        }
        await bothReadGate;
        return target;
      });
    try {
      const [first, second] = await Promise.all([
        request(app.getHttpServer())
          .post(`/api/tyre-sets/${setId}/move`)
          .set('Authorization', `Bearer ${authToken}`)
          .send({ locationId: storageLocation2Id }),
        request(app.getHttpServer())
          .post(`/api/tyre-sets/${setId}/move`)
          .set('Authorization', `Bearer ${authToken}`)
          .send({ locationId: storageLocation3Id }),
      ]);

      expect(reads).toBe(2);
      const statuses = [first.status, second.status].sort();
      expect(statuses).toEqual([200, 409]);
      const conflict = first.status === 409 ? first : second;
      expect(conflict.body.code).toBe('TYRE_SET_STATE_CHANGED');
    } finally {
      hold.mockRestore();
    }
  });

  it('rejects check-in after dispose with 409', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/tyre-sets')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        locationId: storageLocationId,
        label: 'Dispose me',
        season: 'WINTER',
      })
      .expect(201);

    const setId = createRes.body.id;
    const document = await tenantPrisma.tyreSetDocument.create({
      data: {
        tenant_id: tenantId,
        tyre_set_id: setId,
        kind: 'CONSENT',
        storage_bucket: 'test-bucket',
        storage_key: 'consent',
        mime_type: 'application/pdf',
        size_bytes: 1,
        filename: 'consent.pdf',
      },
    });
    await request(app.getHttpServer())
      .post(`/api/tyre-sets/${setId}/dispose`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        ...consentedDisposal(),
        consentType: 'WRITTEN',
        documentId: document.id,
      })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/tyre-sets/${setId}/check-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ locationId: storageLocationId })
      .expect(409);
  });

  it('rejects backdated storage events with 422', async () => {
    const clock = app.get(TyreStorageClock);
    clock.setOverride(new Date('2026-06-01T12:00:00.000Z'));

    const createRes = await request(app.getHttpServer())
      .post('/api/tyre-sets')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        locationId: storageLocationId,
        label: 'Timeline',
        season: 'WINTER',
      })
      .expect(201);

    const setId = createRes.body.id;
    clock.setOverride(new Date('2026-06-15T12:00:00.000Z'));

    await request(app.getHttpServer())
      .post(`/api/tyre-sets/${setId}/check-out`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ occurredAt: '2026-06-10T12:00:00.000Z' })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/tyre-sets/${setId}/check-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        locationId: storageLocationId,
        occurredAt: '2026-06-05T12:00:00.000Z',
      })
      .expect(422);

    clock.setOverride(null);
  });

  const wheelAt = (position: string, mm: number) => ({
    position,
    treadInnerMm: mm,
    treadMiddleMm: mm,
    treadOuterMm: mm,
    season: 'WINTER',
  });

  async function createMeasuredSet(label: string, vehicle: string | null) {
    const res = await request(app.getHttpServer())
      .post('/api/tyre-sets')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId: vehicle,
        locationId: storageLocationId,
        label,
        season: 'WINTER',
      })
      .expect(201);
    return res.body;
  }

  const setAction = (setId: string, action: string, body: object) =>
    request(app.getHttpServer())
      .post(`/api/tyre-sets/${setId}/${action}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send(body);

  it('saves and evaluates a single tread value when checking a tyre set in', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/tyre-sets')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId,
        label: 'Single tread winter',
        season: 'WINTER',
      })
      .expect(201);
    const checkedIn = await setAction(created.body.id, 'check-in', {
      locationId: storageLocationId,
      wheels: (['FL', 'FR', 'RL', 'RR'] as const).map((position) => ({
        position,
        treadMiddleMm: 3.5,
        season: 'WINTER',
      })),
    }).expect(200);
    expect(checkedIn.body.status).toBe('IN_STORAGE');
    expect(checkedIn.body.latestMeasurement.worstStatus).toBe('URGENT');
    expect(checkedIn.body.latestMeasurement.wheels).toHaveLength(4);
    for (const reading of checkedIn.body.latestMeasurement.wheels) {
      expect(reading).toMatchObject({
        treadInnerMm: null,
        treadMiddleMm: 3.5,
        treadOuterMm: null,
        evaluation: expect.objectContaining({
          minimumTreadMm: 3.5,
          treadPointsMeasured: 1,
          status: 'URGENT',
          reasonCodes: expect.arrayContaining(['AT_WINTER_TREAD_INSUFFICIENT']),
        }),
      });
    }
  });

  it('records measurements on check-in, check-out and inspection and shows the latest', async () => {
    const created = await createMeasuredSet('Measured set', vehicleId);
    expect(created.latestMeasurement).toBeNull();
    const setId = created.id;

    const checkOut = await setAction(setId, 'check-out', {
      wheels: [
        wheelAt('FL', 4),
        wheelAt('FR', 4),
        wheelAt('RL', 3.2),
        wheelAt('RR', 3.2),
      ],
    }).expect(200);
    expect(checkOut.body.latestMeasurement).toMatchObject({
      tyreSetId: setId,
      vehicleId,
      workshopOrderId: null,
      source: 'CAPTURE',
      worstStatus: 'URGENT',
    });
    expect(checkOut.body.latestMeasurement.wheels).toHaveLength(4);

    const checkIn = await setAction(setId, 'check-in', {
      locationId: storageLocationId,
      wheels: [wheelAt('FL', 6)],
    }).expect(200);
    expect(checkIn.body.latestMeasurement).toMatchObject({
      worstStatus: 'GOOD',
    });
    expect(checkIn.body.latestMeasurement.wheels).toHaveLength(1);

    const inspected = await setAction(setId, 'inspect', {
      wheels: [wheelAt('FR', 2.5)],
    }).expect(200);
    expect(inspected.body.latestMeasurement).toMatchObject({
      tyreSetId: setId,
      worstStatus: 'URGENT',
    });
    expect(inspected.body.latestMeasurement.wheels[0]).toMatchObject({
      position: 'FR',
      treadMiddleMm: 2.5,
      evaluation: expect.objectContaining({ status: 'URGENT' }),
    });

    const measurements = await tenantPrisma.tyreMeasurement.findMany({
      where: { tenant_id: tenantId, tyre_set_id: setId },
      include: { wheels: true },
      orderBy: { measured_at: 'asc' },
    });
    expect(measurements).toHaveLength(3);
    expect(measurements[0].tyre_set_event_id).toBeTruthy();
    expect(measurements[0].workshop_order_id).toBeNull();
    expect(
      measurements.every(
        (row) =>
          row.vehicle_id === vehicleId &&
          row.site_id === siteId &&
          row.source === 'CAPTURE',
      ),
    ).toBe(true);

    const list = await request(app.getHttpServer())
      .get('/api/tyre-sets')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    const row = list.body.data.find(
      (item: { id: string }) => item.id === setId,
    );
    expect(row.latestMeasurement.id).toBe(inspected.body.latestMeasurement.id);

    const plain = await createMeasuredSet('No readings', vehicleId);
    await setAction(plain.id, 'check-out', {}).expect(200);
    expect(
      await tenantPrisma.tyreMeasurement.count({
        where: { tenant_id: tenantId, tyre_set_id: plain.id },
      }),
    ).toBe(0);
  });

  it('prefers the newest capture when measurement times tie', async () => {
    const created = await createMeasuredSet('Tie break', vehicleId);
    const measuredAt = new Date('2026-07-01T08:00:00.000Z');
    const evaluationContext = {
      country: 'AT',
      weightClass: 'UP_TO_3500_KG' as const,
      asOf: measuredAt,
      overrides: {},
    };
    const wheel = (mm: number) => ({
      position: 'FL' as const,
      tread_inner_mm: mm,
      tread_middle_mm: mm,
      tread_outer_mm: mm,
      season: 'WINTER' as const,
      construction: 'RADIAL' as const,
      winter_marking: 'NONE' as const,
      evaluation: evaluateTyreWheel(
        {
          treadInnerMm: mm,
          treadMiddleMm: mm,
          treadOuterMm: mm,
          season: 'WINTER',
          dot: null,
        },
        evaluationContext,
      ),
    });
    const measurement = (id: string, mm: number, createdAt: Date) => ({
      id,
      tenant_id: tenantId,
      site_id: siteId,
      vehicle_id: vehicleId,
      tyre_set_id: created.id,
      measured_at: measuredAt,
      measured_by_name: 'Tie test',
      country: 'AT',
      weight_class: 'UP_TO_3500_KG' as const,
      weight_class_source: 'DEFAULT' as const,
      source: 'CAPTURE' as const,
      createdAt,
      wheels: { create: [wheel(mm)] },
    });
    await tenantPrisma.tyreMeasurement.create({
      data: measurement(
        'ffffffff-ffff-4fff-8fff-ffffffffffff',
        6,
        new Date('2026-07-01T08:00:01.000Z'),
      ),
    });
    await tenantPrisma.tyreMeasurement.create({
      data: measurement(
        '00000000-0000-4000-8000-000000000000',
        2,
        new Date('2026-07-01T08:00:02.000Z'),
      ),
    });

    const detail = await request(app.getHttpServer())
      .get(`/api/tyre-sets/${created.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(detail.body.latestMeasurement).toMatchObject({
      id: '00000000-0000-4000-8000-000000000000',
      worstStatus: 'URGENT',
    });
  });

  it('records an explicit heavy weight class on hotel captures', async () => {
    const created = await createMeasuredSet('Heavy capture', vehicleId);
    const inspected = await setAction(created.id, 'inspect', {
      wheels: [wheelAt('FL', 4.5)],
      weightClass: 'OVER_3500_KG',
    }).expect(200);
    expect(inspected.body.latestMeasurement).toMatchObject({
      weightClass: 'OVER_3500_KG',
      weightClassSource: 'CAPTURE',
      worstStatus: 'URGENT',
    });
  });

  it('links an event measurement to the workshop order and rejects mismatched parents', async () => {
    const created = await createMeasuredSet('Order linked', vehicleId);
    const order = await tenantPrisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        vehicle_id: vehicleId,
        order_number: `WO-TYRE-${created.id.slice(0, 8)}`,
        odometer: 100,
        fuel_level: 50,
      },
    });
    const res = await setAction(created.id, 'check-out', {
      workshopOrderId: order.id,
      wheels: [wheelAt('RL', 5)],
    }).expect(200);
    expect(res.body.latestMeasurement.workshopOrderId).toBe(order.id);

    const otherVehicle = await tenantPrisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        make: 'Test',
        model: 'Other',
        year: 2020,
        inventory_role: 'CUSTOMER',
      },
    });
    const otherOrder = await tenantPrisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        vehicle_id: otherVehicle.id,
        order_number: `WO-OTHER-${created.id.slice(0, 8)}`,
        odometer: 100,
        fuel_level: 50,
      },
    });
    const other = await createMeasuredSet('Mismatch', vehicleId);
    await setAction(other.id, 'check-out', {
      workshopOrderId: otherOrder.id,
      wheels: [wheelAt('FL', 5)],
    }).expect(422);
    expect(
      await tenantPrisma.tyreMeasurement.count({
        where: { tenant_id: tenantId, tyre_set_id: other.id },
      }),
    ).toBe(0);
  });

  it('rejects readings on unsupported events and sets without a vehicle', async () => {
    const created = await createMeasuredSet('Moved with readings', vehicleId);
    const moved = await setAction(created.id, 'move', {
      locationId: storageLocation2Id,
      wheels: [wheelAt('FL', 5)],
    }).expect(400);
    expect(moved.body.code).toBe('TYRE_MEASUREMENT_EVENT_INVALID');

    const noVehicle = await createMeasuredSet('No vehicle', null);
    const rejected = await setAction(noVehicle.id, 'check-out', {
      wheels: [wheelAt('FL', 5)],
    }).expect(422);
    expect(rejected.body.code).toBe('TYRE_MEASUREMENT_VEHICLE_REQUIRED');

    const media = await setAction(created.id, 'check-out', {
      wheels: [
        {
          ...wheelAt('FL', 5),
          mediaId: '00000000-0000-4000-8000-000000000000',
        },
      ],
    }).expect(400);
    expect(media.body.code).toBe('TYRE_MEASUREMENT_MEDIA_INVALID');
  });

  it('links the earliest open same-site order to due rows and ignores other sites and closed orders (AUT-1123)', async () => {
    const clock = app.get(TyreStorageClock);
    // Fixed scenario clock: day 0 at 00:00 UTC, offsets in whole days.
    const at = (days: number, hour = 0) =>
      new Date(Date.UTC(2026, 10, 30 + days, hour));
    clock.setOverride(at(0, 9));
    try {
      const dueVehicleId = await createPlateSearchVehicle('W-1123QA');
      const dueSet = await tenantPrisma.tyreSet.create({
        data: {
          number: testTyreSetNumber(),
          tenant_id: tenantId,
          customer_id: customerId,
          vehicle_id: dueVehicleId,
          site_id: siteId,
          location_id: storageLocationId,
          label: 'AUT-1123 due',
          season: 'WINTER',
          status: 'IN_STORAGE',
          planned_swap_on: at(5),
        },
      });
      const unbookedVehicleId = await createPlateSearchVehicle('W-1123UB');
      const unbookedSet = await tenantPrisma.tyreSet.create({
        data: {
          number: testTyreSetNumber(),
          tenant_id: tenantId,
          customer_id: customerId,
          vehicle_id: unbookedVehicleId,
          site_id: siteId,
          location_id: storageLocationId,
          label: 'AUT-1123 unbooked',
          season: 'WINTER',
          status: 'IN_STORAGE',
          planned_swap_on: at(6),
        },
      });
      const order = (
        suffix: string,
        orderSiteId: string,
        status: 'SCHEDULED' | 'COMPLETED',
        startsAt: Date,
        orderVehicleId = dueVehicleId,
      ) =>
        tenantPrisma.workshopOrder.create({
          data: {
            tenant_id: tenantId,
            site_id: orderSiteId,
            vehicle_id: orderVehicleId,
            order_number: `WO-1123-${suffix}`,
            status,
            odometer: 100,
            fuel_level: 50,
            scheduled_start_at: startsAt,
          },
        });
      await order('OTHERSITE', branchSiteId, 'SCHEDULED', at(0, 10));
      await order('DONE', siteId, 'COMPLETED', at(1, 7));
      await order('PAST', siteId, 'SCHEDULED', at(-1, 8));
      await order('LATER', siteId, 'SCHEDULED', at(3, 8));
      const next = await order('NEXT', siteId, 'SCHEDULED', at(1, 8));
      await order('DONE-UB', siteId, 'COMPLETED', at(1, 8), unbookedVehicleId);

      const res = await request(app.getHttpServer())
        .get('/api/tyre-sets/due-for-swap')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      const byId = new Map<string, { nextWorkshopOrder: unknown }>(
        res.body.data.map((row: { id: string }) => [row.id, row]),
      );
      expect(byId.get(dueSet.id)?.nextWorkshopOrder).toEqual({
        id: next.id,
        orderNumber: 'WO-1123-NEXT',
        scheduledStartAt: at(1, 8).toISOString(),
      });
      expect(byId.get(unbookedSet.id)?.nextWorkshopOrder).toBeNull();

      const csv = await request(app.getHttpServer())
        .get('/api/tyre-sets/due-for-swap/export')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(csv.text.split('\n')[0]).toContain(
        'appointment_at,workshop_order_number,condition',
      );
      expect(csv.text).toContain(`${at(1, 8).toISOString()},WO-1123-NEXT`);
    } finally {
      clock.setOverride(null);
    }
  });

  it.each([
    ['/api/tyre-sets/due-for-swap/export', 'ACCOUNTING'],
    ['/api/tyre-sets/due-for-swap/export', 'TECH'],
    ['/api/tyre-sets/due-for-swap', 'ACCOUNTING'],
    [`/api/tyre-sets/resolve?code=${randomUUID()}`, 'ACCOUNTING'],
    [`/api/tyre-sets/by-vehicle/${randomUUID()}`, 'ACCOUNTING'],
    ['/api/tyre-sets/search?q=M-12', 'ACCOUNTING'],
    ['/api/tyre-sets/racks', 'ACCOUNTING'],
  ] as const)('returns 403 for GET %s as %s', async (path, role) => {
    await tenantPrisma.tenantMember.updateMany({
      where: { tenant_id: tenantId, user_id: userId },
      data: { role },
    });
    try {
      await request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(403);
    } finally {
      await tenantPrisma.tenantMember.updateMany({
        where: { tenant_id: tenantId, user_id: userId },
        data: { role: 'ADMIN' },
      });
    }
  });

  it.each(['check-in', 'check-out', 'move'])(
    'returns 403 for POST %s as ACCOUNTING',
    async (action) => {
      const setRole = (role: 'ACCOUNTING' | 'ADMIN') =>
        tenantPrisma.tenantMember.updateMany({
          where: { tenant_id: tenantId, user_id: userId },
          data: { role },
        });
      await setRole('ACCOUNTING');
      try {
        await request(app.getHttpServer())
          .post(`/api/tyre-sets/${randomUUID()}/${action}`)
          .set('Authorization', `Bearer ${authToken}`)
          .send({})
          .expect(403);
      } finally {
        await setRole('ADMIN');
      }
    },
  );

  it('lets TECH read the sets of a vehicle', async () => {
    await tenantPrisma.tenantMember.updateMany({
      where: { tenant_id: tenantId, user_id: userId },
      data: { role: 'TECH' },
    });
    try {
      const res = await request(app.getHttpServer())
        .get(`/api/tyre-sets/by-vehicle/${vehicleId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(
        res.body.data.every(
          (row: { vehicleId: string }) => row.vehicleId === vehicleId,
        ),
      ).toBe(true);
    } finally {
      await tenantPrisma.tenantMember.updateMany({
        where: { tenant_id: tenantId, user_id: userId },
        data: { role: 'ADMIN' },
      });
    }
  });

  it('lets SALES export the due CSV', async () => {
    await tenantPrisma.tenantMember.updateMany({
      where: { tenant_id: tenantId, user_id: userId },
      data: { role: 'SALES' },
    });
    try {
      const response = await request(app.getHttpServer())
        .get('/api/tyre-sets/due-for-swap/export')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(response.text).toContain('season');
    } finally {
      await tenantPrisma.tenantMember.updateMany({
        where: { tenant_id: tenantId, user_id: userId },
        data: { role: 'ADMIN' },
      });
    }
  });

  async function asTech(run: () => Promise<void>): Promise<void> {
    const setRole = (role: 'TECH' | 'ADMIN') =>
      tenantPrisma.tenantMember.updateMany({
        where: { tenant_id: tenantId, user_id: userId },
        data: { role },
      });
    await setRole('TECH');
    try {
      await run();
    } finally {
      await setRole('ADMIN');
    }
  }

  const CUSTOMER_AND_FEE_KEYS = [
    'customerId',
    'customerName',
    'customerPhone',
    'customerEmail',
    'storageFeePeriod',
  ];

  function expectFloorResponse(body: Record<string, unknown>): void {
    for (const key of CUSTOMER_AND_FEE_KEYS) {
      expect(body).not.toHaveProperty(key);
    }
  }

  it('AUT-4182: TECH checks a set out, in and moves it with bin and readings, without customer data or fee', async () => {
    const created = await createMeasuredSet('TECH floor work', vehicleId);
    await asTech(async () => {
      const out = await setAction(created.id, 'check-out', {
        wheels: [wheelAt('FL', 5)],
      }).expect(200);
      expect(out.body.status).toBe('ON_VEHICLE');
      expectFloorResponse(out.body);

      const stored = await setAction(created.id, 'check-in', {
        locationId: storageLocationId,
        binLabel: 'm-12',
        wheels: [wheelAt('FL', 4)],
      }).expect(200);
      expect(stored.body).toMatchObject({
        status: 'IN_STORAGE',
        binLabel: 'M-12',
      });
      expect(stored.body.latestMeasurement.tyreSetId).toBe(created.id);
      expectFloorResponse(stored.body);

      const moved = await setAction(created.id, 'move', {
        locationId: storageLocation2Id,
        binLabel: 'M-13',
      }).expect(200);
      expect(moved.body.locationId).toBe(storageLocation2Id);
      expectFloorResponse(moved.body);

      const inspected = await setAction(created.id, 'inspect', {
        wheels: [wheelAt('FL', 3)],
      }).expect(200);
      expect(inspected.body.latestMeasurement.tyreSetId).toBe(created.id);
      expectFloorResponse(inspected.body);
    });
  });

  it('AUT-4196: the desk records that the customer was informed; TECH gets 403; a disposed set 404', async () => {
    const created = await createMeasuredSet('Informed set', vehicleId);
    expect(created.customerInformedAt).toBeNull();
    await asTech(async () => {
      await setAction(created.id, 'customer-informed', {}).expect(403);
    });
    const informed = await setAction(
      created.id,
      'customer-informed',
      {},
    ).expect(200);
    expect(informed.body.customerInformedAt).toEqual(expect.any(String));
    const read = await request(app.getHttpServer())
      .get(`/api/tyre-sets/${created.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(read.body.customerInformedAt).toBe(informed.body.customerInformedAt);

    await tenantPrisma.tyreSet.updateMany({
      where: { id: created.id, tenant_id: tenantId },
      data: { status: 'DISPOSED' },
    });
    await setAction(created.id, 'customer-informed', {}).expect(404);
  });

  it('AUT-4196: the list filters by worn tread, in offset, cursor and count reads', async () => {
    const worn = await createMeasuredSet('Condition worn', vehicleId);
    const good = await createMeasuredSet('Condition good', vehicleId);
    for (const [set, depth] of [
      [worn, 1.5],
      [good, 7],
    ] as const) {
      await setAction(set.id, 'inspect', {
        wheels: [wheelAt('FL', depth)],
      }).expect(200);
    }
    const get = (path: string) =>
      request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${authToken}`);
    const listed = await get(
      '/api/tyre-sets?condition=LOW_TREAD&search=Condition',
    ).expect(200);
    expect(listed.body.data.map((row: { id: string }) => row.id)).toEqual([
      worn.id,
    ]);
    const old = await get(
      '/api/tyre-sets?condition=TOO_OLD&search=Condition',
    ).expect(200);
    expect(old.body.data).toEqual([]);
    // The web list pages by cursor and shows the capped count next to it.
    const scopeContext = (
      await request(app.getHttpServer())
        .post('/api/auth/scope-context')
        .set('Authorization', `Bearer ${authToken}`)
        .send({})
        .expect(200)
    ).body.scopeContext as string;
    const scoped = (path: string) =>
      get(path).set(SCOPE_CONTEXT_HEADER, scopeContext).expect(200);
    const cursor = await scoped(
      '/api/tyre-sets?condition=LOW_TREAD&search=Condition&pagination=cursor',
    );
    expect(cursor.body.data.map((row: { id: string }) => row.id)).toEqual([
      worn.id,
    ]);
    const count = await scoped(
      '/api/tyre-sets/capped-count?condition=LOW_TREAD&search=Condition',
    );
    expect(count.body).toMatchObject({ count: 1 });
    await get('/api/tyre-sets?condition=BROKEN').expect(400);
  });

  it('AUT-4182: TECH cannot dispose, delete, edit, create or bill the fee', async () => {
    const created = await createMeasuredSet('TECH no dispose', vehicleId);
    await asTech(async () => {
      await setAction(created.id, 'dispose', {}).expect(403);
      const server = app.getHttpServer();
      const auth = { Authorization: `Bearer ${authToken}` };
      await request(server)
        .delete(`/api/tyre-sets/${created.id}`)
        .set(auth)
        .expect(403);
      await request(server)
        .patch(`/api/tyre-sets/${created.id}`)
        .set(auth)
        .send({ label: 'x' })
        .expect(403);
      await request(server)
        .post('/api/tyre-sets')
        .set(auth)
        .send({ customerId, label: 'x', season: 'WINTER' })
        .expect(403);
      await setAction(created.id, 'check-out', {}).expect(200);
      await setAction(created.id, 'check-in', {
        locationId: storageLocationId,
        billStorageFee: true,
      }).expect(403);
    });
    const after = await tenantPrisma.tyreSet.findFirstOrThrow({
      where: { id: created.id },
    });
    expect(after.status).toBe('ON_VEHICLE');
  });

  it('AUT-4182: TECH searches by plate, bin and TS number on the own site only and reads the racks', async () => {
    const created = await createMeasuredSet('TECH search', vehicleId);
    await setAction(created.id, 'move', {
      locationId: storageLocationId,
      binLabel: 'SRCH-7',
    }).expect(200);
    const { number } = await tenantPrisma.tyreSet.findFirstOrThrow({
      where: { id: created.id },
    });
    const elsewhere = await createPlateSearchSet(
      vehicleId,
      branchSiteId,
      'TECH search other site',
    );
    await tenantPrisma.tyreSet.update({
      where: { id: elsewhere.id },
      data: { bin_label: 'SRCH-7' },
    });
    const hiddenRackIds: string[] = [];
    for (const hidden of [{ is_active: false }, { is_system: true }]) {
      const rack = await tenantPrisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          code: `HIDDEN-RACK-${hiddenRackIds.length}`,
          name: 'Hidden rack',
          type: 'customer_storage',
          ...hidden,
        },
      });
      hiddenRackIds.push(rack.id);
    }
    await asTech(async () => {
      const search = (q: string) =>
        request(app.getHttpServer())
          .get('/api/tyre-sets/search')
          .query({ q })
          .set('Authorization', `Bearer ${authToken}`)
          .expect(200);
      for (const q of ['srch-7', number, 'w-test-1']) {
        const res = await search(q);
        const ids = res.body.data.map((row: { id: string }) => row.id);
        expect(ids).toContain(created.id);
        expect(ids).not.toContain(elsewhere.id);
        expect(JSON.stringify(res.body)).not.toContain('Pilot');
        expect(JSON.stringify(res.body)).not.toContain('+43123456789');
        res.body.data.forEach(expectFloorResponse);
      }
      // A customer name is not a search key, and an empty term lists nothing.
      expect((await search('Pilot Customer')).body.data).toEqual([]);
      expect((await search('  ')).body.data).toEqual([]);

      const racks = await request(app.getHttpServer())
        .get('/api/tyre-sets/racks')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      const rackIds = racks.body.map((rack: { id: string }) => rack.id);
      expect(rackIds).toContain(storageLocationId);
      expect(rackIds).not.toContain(otherSiteLocationId);
      for (const hiddenId of hiddenRackIds) {
        expect(rackIds).not.toContain(hiddenId);
      }

      await setAction(elsewhere.id, 'check-out', {}).expect(404);
      await setAction(created.id, 'move', {
        locationId: otherSiteLocationId,
      }).expect(422);
      await request(app.getHttpServer())
        .post(`/api/tyre-sets/${created.id}/check-out`)
        .set('Authorization', `Bearer ${otherAuthToken}`)
        .send({})
        .expect(404);

      // Check-out keeps bin_label in the row, but the set is no longer in that Fach.
      await setAction(created.id, 'check-out', {}).expect(200);
      expect((await search('srch-7')).body.data).toEqual([]);
      const gone = (await search(number)).body.data[0];
      expect(gone).toMatchObject({
        id: created.id,
        locationCode: null,
        binLabel: null,
      });
    });
  });

  it('AUT-4182: the search lists the exact Fach first and flags a cut-off list', async () => {
    const ids: string[] = [];
    const createInBin = async (binLabel: string) => {
      const set = await createPlateSearchSet(vehicleId, siteId, 'Cut-off');
      await tenantPrisma.tyreSet.update({
        where: { id: set.id },
        data: { bin_label: binLabel },
      });
      ids.push(set.id);
    };
    try {
      // The exact Fach is the oldest row, so recency alone would cut it off.
      await createInBin('CUT-1');
      for (let i = 0; i < 26; i += 1) {
        await createInBin(`CUT-1${String(i).padStart(2, '0')}`);
      }
      const res = await request(app.getHttpServer())
        .get('/api/tyre-sets/search')
        .query({ q: 'cut-1' })
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(res.body.data).toHaveLength(25);
      expect(res.body.data[0].id).toBe(ids[0]);
      expect(res.body.hasMore).toBe(true);
    } finally {
      await tenantPrisma.tyreSet.deleteMany({
        where: { tenant_id: tenantId, id: { in: ids } },
      });
    }
  });

  it('does not let another tenant inspect or read hotel measurements', async () => {
    const created = await createMeasuredSet('Isolated', vehicleId);
    await setAction(created.id, 'inspect', {
      wheels: [wheelAt('FL', 5)],
    }).expect(200);
    await request(app.getHttpServer())
      .post(`/api/tyre-sets/${created.id}/inspect`)
      .set('Authorization', `Bearer ${otherAuthToken}`)
      .send({ wheels: [wheelAt('FL', 3)] })
      .expect(404);
    expect(
      await tenantPrisma.tyreMeasurement.count({
        where: { tenant_id: tenantId, tyre_set_id: created.id },
      }),
    ).toBe(1);
  });

  it('AUT-1200: a web inspection keeps the CAPTURE source and no source reference', async () => {
    const created = await createMeasuredSet('Capture source', vehicleId);
    await setAction(created.id, 'inspect', {
      wheels: [wheelAt('FL', 5)],
    }).expect(200);

    const rows = await tenantPrisma.tyreMeasurement.findMany({
      where: { tenant_id: tenantId, tyre_set_id: created.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: 'CAPTURE', source_ref: null });
  });

  it('finds all sets of a vehicle when the plate is typed with spaces', async () => {
    const labels = await labelsForVehicleSearch('W 471 TS');
    expect(labels).toEqual(expect.arrayContaining(PLATE_SEARCH_LABELS));
  });

  it('finds all sets of a vehicle when the plate is typed lower case with hyphen', async () => {
    const labels = await labelsForVehicleSearch('w-471-ts');
    expect(labels).toEqual(expect.arrayContaining(PLATE_SEARCH_LABELS));
  });

  it('finds all sets of a vehicle when the plate is typed without separators', async () => {
    const labels = await labelsForVehicleSearch('W471TS');
    expect(labels).toEqual(expect.arrayContaining(PLATE_SEARCH_LABELS));
  });

  it('finds sets of a vehicle by a VIN part', async () => {
    const labels = await labelsForVehicleSearch('VIN9000');
    expect(labels).toEqual(expect.arrayContaining(PLATE_SEARCH_LABELS));
  });

  it('keeps plate search inside the active site', async () => {
    const labels = await labelsForVehicleSearch('W 471 TS');
    expect(labels).toEqual(expect.arrayContaining(PLATE_SEARCH_LABELS));
    expect(labels).not.toContain('Plate search twin');
    expect(labels).not.toContain('Plate search other');
  });

  it('normalizes binLabel on check-in, keeps it on check-out, allows same-rack move to new bin, and clears on empty check-in', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/tyre-sets')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId,
        label: 'Fach lifecycle',
        season: 'WINTER',
      })
      .expect(201);
    const setId = createRes.body.id;

    // Scenario 1: Einlagern with binLabel " a3 " stores "A3"
    const checkInRes = await setAction(setId, 'check-in', {
      locationId: storageLocationId,
      binLabel: ' a3 ',
    }).expect(200);
    expect(checkInRes.body.binLabel).toBe('A3');

    // Scenario 2: Umlagern with same rack and new Fach returns 200, MOVED event, updated binLabel
    const moveRes = await setAction(setId, 'move', {
      locationId: storageLocationId,
      binLabel: ' b4 ',
    }).expect(200);
    expect(moveRes.body.locationId).toBe(storageLocationId);
    expect(moveRes.body.binLabel).toBe('B4');
    expect(moveRes.body.events[0].eventType).toBe('MOVED');

    // Scenario 4: Auslagern clears locationId and keeps binLabel unchanged
    const checkOutRes = await setAction(setId, 'check-out', {}).expect(200);
    expect(checkOutRes.body.status).toBe('ON_VEHICLE');
    expect(checkOutRes.body.locationId).toBeNull();
    expect(checkOutRes.body.binLabel).toBe('B4');

    // Anti-criterion: Einlagern with binLabel "" after kept Fach stores NULL
    const reCheckInRes = await setAction(setId, 'check-in', {
      locationId: storageLocationId,
      binLabel: '',
    }).expect(200);
    expect(reCheckInRes.body.binLabel).toBeNull();

    // Scenario 5: Double tap Einlagern on IN_STORAGE set returns 409 TYRE_SET_STATE_CHANGED with no second CHECK_IN event
    const doubleTapRes = await setAction(setId, 'check-in', {
      locationId: storageLocationId,
      binLabel: 'C1',
    }).expect(409);
    expect(doubleTapRes.body.code).toBe('TYRE_SET_STATE_CHANGED');

    const checkInCount = await tenantPrisma.tyreSetEvent.count({
      where: {
        tenant_id: tenantId,
        tyre_set_id: setId,
        event_type: 'CHECK_IN',
      },
    });
    expect(checkInCount).toBe(2);
  });

  it('AUT-4176: the history names person, places and km, and records a Fach changed under Bearbeiten', async () => {
    await prisma.user.update({
      where: { id: userId },
      data: { firstName: 'Lukas', lastName: 'Lager' },
    });
    const auth = { Authorization: `Bearer ${authToken}` };
    const createRes = await request(app.getHttpServer())
      .post('/api/tyre-sets')
      .set(auth)
      .send({ customerId, label: 'History', season: 'WINTER' })
      .expect(201);
    const setId = createRes.body.id;
    await setAction(setId, 'check-in', {
      locationId: storageLocationId,
      binLabel: 'V-1',
    }).expect(200);
    await setAction(setId, 'move', {
      locationId: storageLocation2Id,
      binLabel: 'V-2',
      odometer: 45300,
    }).expect(200);
    const patch = (body: object) =>
      request(app.getHttpServer())
        .patch(`/api/tyre-sets/${setId}`)
        .set(auth)
        .send(body)
        .expect(200);
    await patch({ binLabel: 'v-3' });
    const res = await patch({ binLabel: 'V-3', label: 'History 2' });

    const codes = await tenantPrisma.storageLocation.findMany({
      where: {
        tenant_id: tenantId,
        id: { in: [storageLocationId, storageLocation2Id] },
      },
      select: { id: true, code: true },
    });
    const code = (id: string) => codes.find((row) => row.id === id)?.code;
    const first = `${code(storageLocationId)} · V-1`;
    const second = `${code(storageLocation2Id)} · V-2`;
    const third = `${code(storageLocation2Id)} · V-3`;
    expect(res.body.events).toHaveLength(3);
    expect(res.body.events).toMatchObject([
      { eventType: 'MOVED', fromPlace: second, toPlace: third },
      {
        eventType: 'MOVED',
        fromPlace: first,
        toPlace: second,
        odometer: 45300,
      },
      { eventType: 'CHECK_IN', fromPlace: null, toPlace: first },
    ]);
    for (const event of res.body.events) {
      expect(event.actorName).toBe('Lukas Lager');
    }
  });

  describe('one-transaction create (AUT-1128)', () => {
    const fourWheels = (extra: Record<string, unknown> = {}) =>
      (['FL', 'FR', 'RL', 'RR'] as const).map((position) => ({
        position,
        treadMiddleMm: 6,
        season: 'WINTER',
        brand: position.startsWith('F') ? 'Front brand' : 'Rear brand',
        model: 'Alpin',
        size: position.startsWith('F') ? '225/45 R17' : '245/40 R17',
        dot: position.startsWith('F') ? '2321' : '1822',
        ...extra,
      }));

    const postSet = (
      body: object,
      options: { key?: string; token?: string } = {},
    ) => {
      const req = request(app.getHttpServer())
        .post('/api/tyre-sets')
        .set('Authorization', options.token ?? `Bearer ${authToken}`);
      if (options.key) req.set('Idempotency-Key', options.key);
      return req.send(body);
    };

    const baseBody = (label: string, extra: object = {}) => ({
      customerId,
      vehicleId,
      locationId: storageLocationId,
      label,
      season: 'WINTER',
      ...extra,
    });

    const counts = async () => ({
      sets: await tenantPrisma.tyreSet.count({
        where: { tenant_id: tenantId },
      }),
      events: await tenantPrisma.tyreSetEvent.count({
        where: { tenant_id: tenantId },
      }),
      measurements: await tenantPrisma.tyreMeasurement.count({
        where: { tenant_id: tenantId },
      }),
    });

    it('creates set, CHECK_IN event and measurement in one request', async () => {
      const res = await postSet(
        baseBody('One step', { binLabel: ' a7 ', wheels: fourWheels() }),
      ).expect(201);
      expect(res.body).toMatchObject({
        status: 'IN_STORAGE',
        locationId: storageLocationId,
        binLabel: 'A7',
        brand: 'Front brand · Rear brand',
        model: 'Alpin',
        dimension: '225/45 R17 · 245/40 R17',
      });
      expect(res.body.latestMeasurement.wheels).toHaveLength(4);
      const events = await tenantPrisma.tyreSetEvent.findMany({
        where: { tenant_id: tenantId, tyre_set_id: res.body.id },
      });
      expect(events).toHaveLength(1);
      expect(events[0].event_type).toBe('CHECK_IN');
      expect(events[0].to_location_id).toBe(storageLocationId);
      const measurements = await tenantPrisma.tyreMeasurement.findMany({
        where: { tenant_id: tenantId, tyre_set_id: res.body.id },
      });
      expect(measurements).toHaveLength(1);
      expect(measurements[0].tyre_set_event_id).toBe(events[0].id);
    });

    it('writes nothing when the measurement is invalid', async () => {
      const before = await counts();
      const invalid = await postSet(
        baseBody('Atomic invalid', {
          wheels: fourWheels({
            mediaId: '11111111-1111-4111-8111-111111111111',
          }),
        }),
      ).expect(400);
      expect(invalid.body.code).toBe('TYRE_MEASUREMENT_MEDIA_INVALID');
      await postSet(
        baseBody('Atomic range', {
          wheels: [{ ...fourWheels()[0], treadMiddleMm: -1 }],
        }),
      ).expect(400);
      await postSet(
        baseBody('Atomic no vehicle', {
          vehicleId: undefined,
          wheels: fourWheels(),
        }),
      ).expect(422);
      expect(await counts()).toEqual(before);
    });

    it('rolls back set and CHECK_IN when the measurement write fails in the transaction', async () => {
      const before = await counts();
      const failed = await postSet(
        baseBody('Atomic rollback', {
          wheels: fourWheels({ dot: '0099' }),
        }),
      ).expect(400);
      expect(failed.body.code).toBe('TYRE_DOT_INVALID_WEEK');
      expect(await counts()).toEqual(before);
      expect(
        await tenantPrisma.tyreSet.count({
          where: { tenant_id: tenantId, label: 'Atomic rollback' },
        }),
      ).toBe(0);
    });

    it('returns the first set for a repeated Idempotency-Key', async () => {
      const key = `idem-${Date.now()}-same`;
      const body = baseBody('Idempotent', { wheels: fourWheels() });
      const first = await postSet(body, { key }).expect(201);
      const second = await postSet(body, { key }).expect(200);
      expect(second.body.id).toBe(first.body.id);
      expect(
        await tenantPrisma.tyreSet.count({
          where: { tenant_id: tenantId, label: 'Idempotent' },
        }),
      ).toBe(1);
    });

    it('rejects the same key with a different payload', async () => {
      const key = `idem-${Date.now()}-diff`;
      await postSet(baseBody('Idem diff'), { key }).expect(201);
      const conflict = await postSet(baseBody('Idem diff other'), {
        key,
      }).expect(409);
      expect(conflict.body.code).toBe('TYRE_SET_IDEMPOTENCY_CONFLICT');
    });

    it('does not share keys across users', async () => {
      const key = `idem-${Date.now()}-user`;
      const otherUser = await createMemberBearer(
        prisma,
        app.get(AuthService),
        tenantFixture,
        'OWNER',
      );
      const owner = await prisma.user.update({
        where: { firebaseUid: `e2e-owner-${tenantId}` },
        data: { active_site_id: siteId },
      });
      await tenantPrisma.siteMembership.create({
        data: { tenant_id: tenantId, user_id: owner.id, site_id: siteId },
      });
      const mine = await postSet(baseBody('Idem user'), { key }).expect(201);
      const theirs = await postSet(baseBody('Idem user'), {
        key,
        token: otherUser,
      }).expect(201);
      expect(theirs.body.id).not.toBe(mine.body.id);
    });

    it.each(['TECH', 'ACCOUNTING'] as const)(
      'refuses a one-step create for %s with 403 and writes nothing',
      async (role) => {
        const before = await counts();
        await tenantPrisma.tenantMember.updateMany({
          where: { tenant_id: tenantId, user_id: userId },
          data: { role },
        });
        try {
          await postSet(baseBody('Role denied', { wheels: fourWheels() }), {
            key: `idem-${Date.now()}-${role}`,
          }).expect(403);
        } finally {
          await tenantPrisma.tenantMember.updateMany({
            where: { tenant_id: tenantId, user_id: userId },
            data: { role: 'ADMIN' },
          });
        }
        expect(await counts()).toEqual(before);
      },
    );

    const wheelsAt = (...positions: string[]) =>
      positions.map((position) => ({ ...fourWheels()[0], position }));

    it.each([
      [['RL', 'RR']],
      [['FL', 'FR', 'RL', 'RR', 'SPARE']],
    ])(
      'takes the number of wheels from the measured wheels %s',
      async (positions) => {
        const res = await postSet(
          baseBody(`Count ${positions.length}`, {
            wheels: wheelsAt(...positions),
          }),
        ).expect(201);
        expect(res.body.tyreCount).toBe(positions.length);
      },
    );

    it('refuses a number of wheels that differs from the measured wheels and writes nothing', async () => {
      const before = await counts();
      const res = await postSet(
        baseBody('Count mismatch', {
          tyreCount: 4,
          wheels: wheelsAt('FL', 'FR'),
        }),
      ).expect(400);
      expect(res.body.code).toBe('TYRE_SET_COUNT_MISMATCH');
      expect(await counts()).toEqual(before);
    });

    it('changes the number of wheels with a matching CHECK_IN only', async () => {
      const set = await postSet(
        baseBody('Count check-in', { wheels: fourWheels() }),
      ).expect(201);
      const act = (action: string, body: object) =>
        request(app.getHttpServer())
          .post(`/api/tyre-sets/${set.body.id}/${action}`)
          .set('Authorization', `Bearer ${authToken}`)
          .send(body);
      await act('check-out', {}).expect(200);

      const refused = await act('check-in', {
        locationId: storageLocationId,
        tyreCount: 2,
        wheels: fourWheels(),
      }).expect(400);
      expect(refused.body.code).toBe('TYRE_SET_COUNT_MISMATCH');

      const stored = await act('check-in', {
        locationId: storageLocationId,
        tyreCount: 2,
        wheels: wheelsAt('FL', 'FR'),
      }).expect(200);
      expect(stored.body.tyreCount).toBe(2);
    });

    it('creates without wheels like before', async () => {
      const res = await postSet(baseBody('No wheels')).expect(201);
      expect(res.body.status).toBe('IN_STORAGE');
      expect(res.body.latestMeasurement).toBeNull();
    });
  });

  describe('tyre set number (AUT-1199)', () => {
    const create = (label: string) =>
      request(app.getHttpServer())
        .post('/api/tyre-sets')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ customerId, label, season: 'WINTER' })
        .expect(201);

    const numberOf = (value: string) => Number(value.slice('TS-'.length));

    it('WHEN two sets are created THEN they get consecutive TS- numbers', async () => {
      const first = await create('Number one');
      const second = await create('Number two');
      expect(first.body.number).toMatch(/^TS-\d{6}$/);
      expect(numberOf(second.body.number)).toBe(
        numberOf(first.body.number) + 1,
      );
    });

    it('WHEN a set is deleted THEN its number is never reused', async () => {
      const first = await create('Number gap one');
      await request(app.getHttpServer())
        .delete(`/api/tyre-sets/${first.body.id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      const next = await create('Number gap two');
      expect(numberOf(next.body.number)).toBe(numberOf(first.body.number) + 1);
    });

    it('WHEN a set is searched by its number THEN it is found in the list and detail shows the number', async () => {
      const created = await create('Number search');
      const res = await request(app.getHttpServer())
        .get('/api/tyre-sets')
        .query({ search: created.body.number.toLowerCase() })
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(res.body.data.map((row: { id: string }) => row.id)).toEqual([
        created.body.id,
      ]);
      expect(res.body.data[0].number).toBe(created.body.number);
      const detail = await request(app.getHttpServer())
        .get(`/api/tyre-sets/${created.body.id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(detail.body.number).toBe(created.body.number);
    });

    it('WHEN Cmd+K searches the number THEN the set is a hit', async () => {
      const created = await create('Number cmdk');
      const res = await request(app.getHttpServer())
        .get('/api/search')
        .query({ q: created.body.number })
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      const ids = JSON.stringify(res.body);
      expect(ids).toContain(created.body.id);
    });
  });

  describe('resolve (AUT-1134)', () => {
    const resolve = (code: string, token = authToken) =>
      request(app.getHttpServer())
        .get('/api/tyre-sets/resolve')
        .query({ code })
        .set(
          'Authorization',
          token.startsWith('Bearer ') ? token : `Bearer ${token}`,
        );

    const setFlag = (enabled: boolean) =>
      tenantPrisma.tyreStorageSettings.upsert({
        where: { tenant_id: tenantId },
        create: { tenant_id: tenantId, tyre_qr_scan_enabled: enabled },
        update: { tyre_qr_scan_enabled: enabled },
      });

    const createSet = (
      label: string,
      setSiteId: string,
      id: string = randomUUID(),
      number: string = testTyreSetNumber(),
    ) =>
      tenantPrisma.tyreSet.create({
        data: {
          id,
          number,
          tenant_id: tenantId,
          customer_id: customerId,
          site_id: setSiteId,
          label,
          season: 'WINTER',
          status: 'IN_STORAGE',
        },
      });

    let mainSet: { id: string };
    let foreignSet: { id: string };
    let notFoundBody: unknown;

    beforeAll(async () => {
      await setFlag(true);
      mainSet = await createSet('Resolve main', siteId);
      const foreignTenant = await createTestTenant(prisma, 'tyre-resolve-b');
      const foreignPrisma = createTenantAwarePrisma(
        prisma,
        foreignTenant.tenantId,
      );
      const foreignCustomer = await foreignPrisma.customer.create({
        data: {
          tenant_id: foreignTenant.tenantId,
          first_name: 'Other',
          last_name: 'Tenant',
          email: `other-${foreignTenant.tenantId}@example.com`,
          type: 'PRIVATE',
        },
      });
      const foreignSite = await foreignPrisma.site.findFirstOrThrow({
        where: { tenant_id: foreignTenant.tenantId, code: 'MAIN' },
      });
      foreignSet = await foreignPrisma.tyreSet.create({
        data: {
          number: testTyreSetNumber(),
          tenant_id: foreignTenant.tenantId,
          customer_id: foreignCustomer.id,
          site_id: foreignSite.id,
          label: 'Foreign',
          season: 'WINTER',
          status: 'IN_STORAGE',
        },
      });
    });

    afterAll(async () => {
      await tenantPrisma.tyreStorageSettings.deleteMany({
        where: { tenant_id: tenantId },
      });
    });

    it('resolves a label URL from any origin, a UUID and the 8-character code', async () => {
      const url = `https://qa.example.test/tyre-sets/${mainSet.id}?x=1#y`;
      for (const code of [
        url,
        mainSet.id,
        mainSet.id.slice(0, 8).toUpperCase(),
      ]) {
        const res = await resolve(code).expect(200);
        expect(res.body).toEqual({
          id: mainSet.id,
          siteId,
          siteName: expect.any(String),
        });
      }
    });

    it('WHEN the set number is typed THEN TS-, short and bare forms resolve it and Cmd+K finds the code', async () => {
      const set = await createSet(
        'Resolve numbered',
        siteId,
        randomUUID(),
        'TS-900036',
      );
      for (const code of ['TS-900036', 'ts900036', '900036']) {
        const res = await resolve(code).expect(200);
        expect(res.body.id).toBe(set.id);
      }
      const search = await request(app.getHttpServer())
        .get('/api/search')
        .query({ q: set.id.slice(0, 8).toUpperCase() })
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(JSON.stringify(search.body)).toContain(set.id);
    });

    it("answers 404 with one identical body for another tenant's set and an unauthorised site", async () => {
      const hidden = await createSet('Resolve hidden', branchSiteId);
      const missing = await resolve(randomUUID()).expect(404);
      notFoundBody = missing.body;
      const foreign = await resolve(foreignSet.id).expect(404);
      const unauthorised = await resolve(hidden.id).expect(404);
      expect(foreign.body).toEqual(notFoundBody);
      expect(unauthorised.body).toEqual(notFoundBody);
      expect(JSON.stringify(notFoundBody)).toContain('TYRE_SET_NOT_FOUND');
    });

    it('resolves a set on another site the caller is authorised for', async () => {
      const branchSet = await createSet(
        'Resolve branch',
        branchSiteId,
        randomUUID(),
        'TS-900037',
      );
      await tenantPrisma.siteMembership.create({
        data: { tenant_id: tenantId, user_id: userId, site_id: branchSiteId },
      });
      try {
        for (const code of [branchSet.id, 'TS-900037']) {
          const res = await resolve(code).expect(200);
          expect(res.body.siteId).toBe(branchSiteId);
          expect(res.body.siteName).toBe('Branch site');
        }
      } finally {
        await tenantPrisma.siteMembership.deleteMany({
          where: {
            tenant_id: tenantId,
            user_id: userId,
            site_id: branchSiteId,
          },
        });
      }
    });

    it('answers 404 TYRE_SET_CODE_AMBIGUOUS when the code matches two sets', async () => {
      const prefix = randomUUID().slice(0, 8);
      await createSet(
        'Ambiguous 1',
        siteId,
        `${prefix}-0000-4000-8000-000000000001`,
      );
      await createSet(
        'Ambiguous 2',
        siteId,
        `${prefix}-0000-4000-8000-000000000002`,
      );
      const res = await resolve(prefix).expect(404);
      expect(JSON.stringify(res.body)).toContain('TYRE_SET_CODE_AMBIGUOUS');
    });

    it('answers 404 when the flag is off', async () => {
      await setFlag(false);
      try {
        await resolve(mainSet.id).expect(404);
      } finally {
        await setFlag(true);
      }
    });

    it('lets TECH resolve from the mechanic shell', async () => {
      await tenantPrisma.tenantMember.updateMany({
        where: { tenant_id: tenantId, user_id: userId },
        data: { role: 'TECH' },
      });
      try {
        await resolve(mainSet.id).expect(200);
      } finally {
        await tenantPrisma.tenantMember.updateMany({
          where: { tenant_id: tenantId, user_id: userId },
          data: { role: 'ADMIN' },
        });
      }
    });

    it('answers 429 on the 31st request in a minute for one user', async () => {
      const token = await createMemberBearer(
        prisma,
        app.get(AuthService),
        tenantFixture,
        'SALES',
      );
      const salesUser = await prisma.user.findUniqueOrThrow({
        where: { firebaseUid: `e2e-sales-${tenantId}` },
        select: { id: true },
      });
      await tenantPrisma.siteMembership.create({
        data: { tenant_id: tenantId, user_id: salesUser.id, site_id: siteId },
      });
      for (let i = 0; i < 30; i += 1) {
        await resolve(mainSet.id, token).expect(200);
      }
      await resolve(mainSet.id, token).expect(429);
    });
  });

  describe('AUT-1137: Morgen vorbereiten', () => {
    // Next Monday after today and the Friday before it; derived, never a calendar literal.
    const mondayDate = new Date();
    mondayDate.setUTCHours(0, 0, 0, 0);
    do {
      mondayDate.setUTCDate(mondayDate.getUTCDate() + 1);
    } while (mondayDate.getUTCDay() !== 1);
    const MON = mondayDate.toISOString().slice(0, 10);
    const TUE = new Date(mondayDate.getTime() + 86_400_000)
      .toISOString()
      .slice(0, 10);
    const FRIDAY_NOON = new Date(
      mondayDate.getTime() - 3 * 86_400_000 + 10 * 3_600_000,
    );
    let prepVehicleId: string;
    let orderMon: string;
    let setStored: string;
    let sequence = 0;

    function viennaNine(isoDate: string): Date {
      // 09:00 Vienna in December (UTC+1).
      return new Date(`${isoDate}T08:00:00.000Z`);
    }

    async function createOrder(
      overrides: {
        vehicle?: string;
        status?: 'SCHEDULED' | 'INTAKE' | 'IN_PROGRESS';
        scheduledStartAt?: Date | null;
        site?: string;
      } = {},
    ): Promise<string> {
      sequence += 1;
      const order = await tenantPrisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: overrides.site ?? siteId,
          order_number: `PREP-${tenantId.slice(0, 6)}-${Date.now()}-${sequence}`,
          status: overrides.status ?? 'SCHEDULED',
          customer_id: customerId,
          vehicle_id: overrides.vehicle ?? prepVehicleId,
          odometer: 1000,
          fuel_level: 50,
          scheduled_start_at:
            overrides.scheduledStartAt === undefined
              ? viennaNine(MON)
              : overrides.scheduledStartAt,
        },
      });
      return order.id;
    }

    async function createStoredSet(
      label: string,
      overrides: {
        vehicle?: string;
        status?: 'IN_STORAGE' | 'ON_VEHICLE';
        bin?: string | null;
        site?: string;
        season?: 'SUMMER' | 'WINTER';
      } = {},
    ): Promise<string> {
      const set = await tenantPrisma.tyreSet.create({
        data: {
          number: testTyreSetNumber(),
          tenant_id: tenantId,
          customer_id: customerId,
          vehicle_id: overrides.vehicle ?? prepVehicleId,
          site_id: overrides.site ?? siteId,
          location_id:
            (overrides.site ?? siteId) === branchSiteId
              ? otherSiteLocationId
              : storageLocationId,
          bin_label: overrides.bin === undefined ? 'A3' : overrides.bin,
          label,
          season: overrides.season ?? 'WINTER',
          status: overrides.status ?? 'IN_STORAGE',
        },
      });
      return set.id;
    }

    const list = (query: Record<string, string> = {}, token = authToken) =>
      request(app.getHttpServer())
        .get('/api/tyre-sets/prepare')
        .query(query)
        .set('Authorization', `Bearer ${token}`);
    const tick = (setId: string, orderId: string, token = authToken) =>
      request(app.getHttpServer())
        .put(`/api/tyre-sets/${setId}/preparations`)
        .set('Authorization', `Bearer ${token}`)
        .send({ workshopOrderId: orderId });
    const untick = (
      setId: string,
      orderId: string,
      expectedPreparedAt: string,
    ) =>
      request(app.getHttpServer())
        .delete(`/api/tyre-sets/${setId}/preparations`)
        .query({ workshopOrderId: orderId, expectedPreparedAt })
        .set('Authorization', `Bearer ${authToken}`);
    const setFlag = (enabled: boolean, lead = 1) =>
      tenantPrisma.tyreStorageSettings.upsert({
        where: { tenant_id: tenantId },
        create: {
          tenant_id: tenantId,
          tyre_prepare_list_enabled: enabled,
          prepare_lead_working_days: lead,
        },
        update: {
          tyre_prepare_list_enabled: enabled,
          prepare_lead_working_days: lead,
        },
      });
    const asRole = async (
      role: 'TECH' | 'ACCOUNTING',
      run: () => Promise<void>,
    ) => {
      await tenantPrisma.tenantMember.updateMany({
        where: { tenant_id: tenantId, user_id: userId },
        data: { role },
      });
      try {
        await run();
      } finally {
        await tenantPrisma.tenantMember.updateMany({
          where: { tenant_id: tenantId, user_id: userId },
          data: { role: 'ADMIN' },
        });
      }
    };

    beforeAll(async () => {
      prepVehicleId = await createPlateSearchVehicle('W-PREP-1');
      orderMon = await createOrder();
      setStored = await createStoredSet('Winter prep');
      await tenantPrisma.tyreMeasurement.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          vehicle_id: prepVehicleId,
          tyre_set_id: setStored,
          measured_at: new Date(Date.now() - 86_400_000),
          measured_by_name: 'Tester',
          country: 'AT',
          wheels: {
            create: [
              {
                tenant_id: tenantId,
                position: 'FL',
                tread_middle_mm: 3.1,
                season: 'WINTER',
                evaluation: {
                  status: 'URGENT',
                  reasonCodes: ['DOT_REPLACEMENT_RECOMMENDED'],
                },
              },
              {
                tenant_id: tenantId,
                position: 'FR',
                tread_middle_mm: 6,
                season: 'WINTER',
                evaluation: { status: 'GOOD', reasonCodes: [] },
              },
            ],
          },
        },
      });
      await setFlag(true);
      await tenantPrisma.workshopOpeningHour.upsert({
        where: {
          tenant_id_site_id_weekday: {
            tenant_id: tenantId,
            site_id: siteId,
            weekday: 6,
          },
        },
        create: {
          tenant_id: tenantId,
          site_id: siteId,
          weekday: 6,
          is_closed: true,
        },
        update: { is_closed: true },
      });
    });

    afterAll(async () => {
      app.get(TyreStorageClock).setOverride(null);
      await tenantPrisma.tyreStorageSettings.deleteMany({
        where: { tenant_id: tenantId },
      });
    });

    it('defaults the target to the next working day and lists Regal · Fach with the worst condition', async () => {
      const clock = app.get(TyreStorageClock);
      clock.setOverride(FRIDAY_NOON);
      try {
        const res = await list().expect(200);
        expect(res.body).toMatchObject({
          targetDate: MON,
          leadWorkingDays: 1,
          state: 'OK',
        });
        const row = res.body.items.find(
          (item: { workshopOrderId: string }) =>
            item.workshopOrderId === orderMon,
        );
        expect(row).toMatchObject({
          tyreSetId: setStored,
          locationCode: 'TYRE-RACK',
          binLabel: 'A3',
          worstStatus: 'URGENT',
          dotWarning: true,
          prepared: false,
        });
      } finally {
        clock.setOverride(null);
      }
    });

    it('lists only booked, preparable orders with stored sets', async () => {
      const inProgress = await createOrder({ status: 'IN_PROGRESS' });
      const unbooked = await createOrder({ scheduledStartAt: null });
      const outVehicle = await createPlateSearchVehicle('W-PREP-OUT');
      const outSet = await createStoredSet('Out set', {
        vehicle: outVehicle,
        status: 'ON_VEHICLE',
      });
      const outOrder = await createOrder({ vehicle: outVehicle });
      const res = await list({ date: MON }).expect(200);
      const orderIds = res.body.items.map(
        (item: { workshopOrderId: string }) => item.workshopOrderId,
      );
      expect(orderIds).toContain(orderMon);
      expect(orderIds).not.toContain(inProgress);
      expect(orderIds).not.toContain(unbooked);
      expect(orderIds).not.toContain(outOrder);
      expect(
        res.body.items.map((item: { tyreSetId: string }) => item.tyreSetId),
      ).not.toContain(outSet);
    });

    it('ticks idempotently, keeps the ledger untouched and untick needs the current preparedAt', async () => {
      const events = () =>
        tenantPrisma.tyreSetEvent.count({ where: { tenant_id: tenantId } });
      const eventsBefore = await events();
      const emit = jest.spyOn(
        app.get(DashboardRealtimeService),
        'emitEntityUpdated',
      );
      try {
        const first = await tick(setStored, orderMon).expect(200);
        const second = await tick(setStored, orderMon).expect(200);
        expect(second.body.preparedAt).toBe(first.body.preparedAt);
        expect(
          await tenantPrisma.tyreSetPreparation.count({
            where: { tyre_set_id: setStored, workshop_order_id: orderMon },
          }),
        ).toBe(1);
        expect(emit).toHaveBeenCalledWith(tenantId, {
          type: 'TYRE_SET',
          action: 'UPDATED',
          entityId: setStored,
          siteId,
        });
        expect(await events()).toBe(eventsBefore);

        const listed = await list({ date: MON }).expect(200);
        const row = listed.body.items.find(
          (item: { tyreSetId: string }) => item.tyreSetId === setStored,
        );
        expect(row).toMatchObject({
          prepared: true,
          preparedAt: first.body.preparedAt,
        });

        const stale = await untick(
          setStored,
          orderMon,
          new Date(0).toISOString(),
        ).expect(409);
        expect(stale.body.code).toBe('TYRE_PREPARATION_CHANGED');

        await untick(setStored, orderMon, first.body.preparedAt).expect(200);
        const kept = await tenantPrisma.tyreSetPreparation.findFirstOrThrow({
          where: { tyre_set_id: setStored, workshop_order_id: orderMon },
        });
        expect(kept.unprepared_at).not.toBeNull();
        expect(kept.unprepared_by_user_id).toBe(userId);
        expect(await events()).toBe(eventsBefore);

        const again = await tick(setStored, orderMon).expect(200);
        const cleared = await tenantPrisma.tyreSetPreparation.findFirstOrThrow({
          where: { tyre_set_id: setStored, workshop_order_id: orderMon },
        });
        expect(cleared.unprepared_at).toBeNull();
        expect(cleared.unprepared_by_user_id).toBeNull();
        expect(again.body.prepared).toBe(true);
      } finally {
        emit.mockRestore();
      }
    });

    it('AUT-4163: an oil service is only a maybe, tyre change type and assignment are not', async () => {
      const oilVehicle = await createPlateSearchVehicle('W-PREP-OIL');
      await createStoredSet('Oil summer', { vehicle: oilVehicle });
      const order = await createOrder({ vehicle: oilVehicle });
      await tenantPrisma.workshopOrder.update({
        where: { id: order },
        data: { reported_issue: 'Ölservice' },
      });
      const row = async () => {
        const res = await list({ date: MON }).expect(200);
        return res.body.items.find(
          (item: { workshopOrderId: string }) => item.workshopOrderId === order,
        );
      };
      expect(await row()).toMatchObject({
        maybe: true,
        occasion: 'Ölservice',
      });

      const type = await tenantPrisma.workshopAppointmentType.create({
        data: {
          tenant_id: tenantId,
          name: 'Saisonservice',
          seed_key: 'tyre_change',
          default_duration_minutes: 30,
        },
      });
      try {
        await tenantPrisma.workshopTask.create({
          data: {
            tenant_id: tenantId,
            workshop_order_id: order,
            title: type.name,
          },
        });
        expect(await row()).toMatchObject({
          maybe: false,
          occasion: 'Ölservice · Saisonservice',
        });
      } finally {
        await tenantPrisma.workshopAppointmentType.delete({
          where: { id: type.id },
        });
      }
    });

    it('AUT-4198: a move to a later day reopens the tick and keeps it when moved back', async () => {
      await tenantPrisma.workshopOrder.update({
        where: { id: orderMon },
        data: { scheduled_start_at: viennaNine(TUE) },
      });
      try {
        const tue = await list({ date: TUE }).expect(200);
        const row = tue.body.items.find(
          (item: { tyreSetId: string }) => item.tyreSetId === setStored,
        );
        expect(row).toMatchObject({
          workshopOrderId: orderMon,
          prepared: false,
        });
        expect(tue.body.returns).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ tyreSetId: setStored, reason: 'MOVED' }),
          ]),
        );
        const mon = await list({ date: MON }).expect(200);
        expect(
          mon.body.items.map((item: { tyreSetId: string }) => item.tyreSetId),
        ).not.toContain(setStored);
      } finally {
        await tenantPrisma.workshopOrder.update({
          where: { id: orderMon },
          data: { scheduled_start_at: viennaNine(MON) },
        });
      }
    });

    it('shows only the IN_STORAGE set as occupant of a reused Fach', async () => {
      const reuseVehicle = await createPlateSearchVehicle('W-PREP-REUSE');
      const gone = await createStoredSet('Old occupant', {
        vehicle: reuseVehicle,
        status: 'ON_VEHICLE',
        bin: 'B7',
      });
      const current = await createStoredSet('New occupant', {
        vehicle: reuseVehicle,
        bin: 'B7',
      });
      await createOrder({ vehicle: reuseVehicle });
      const res = await list({ date: MON }).expect(200);
      const bin = res.body.items.filter(
        (item: { binLabel: string | null }) => item.binLabel === 'B7',
      );
      expect(bin.map((item: { tyreSetId: string }) => item.tyreSetId)).toEqual([
        current,
      ]);
      expect(JSON.stringify(res.body)).not.toContain(gone);
    });

    it('answers 404 for sets of another site or tenant and when the flag is off', async () => {
      const otherSiteSet = await createStoredSet('Branch set', {
        site: branchSiteId,
      });
      await tick(otherSiteSet, orderMon).expect(404);
      await createTenantAwarePrisma(
        prisma,
        otherTenantId,
      ).tyreStorageSettings.upsert({
        where: { tenant_id: otherTenantId },
        create: { tenant_id: otherTenantId, tyre_prepare_list_enabled: true },
        update: { tyre_prepare_list_enabled: true },
      });
      await tick(setStored, orderMon, otherAuthToken).expect(404);

      await setFlag(false);
      try {
        await list({ date: MON }).expect(404);
        await tick(setStored, orderMon).expect(404);
      } finally {
        await setFlag(true);
      }
    });

    it('refuses ticking a set that is no longer stored with 409', async () => {
      const outVehicle = await createPlateSearchVehicle('W-PREP-409');
      const out = await createStoredSet('Out 409', {
        vehicle: outVehicle,
        status: 'ON_VEHICLE',
      });
      const order = await createOrder({ vehicle: outVehicle });
      const res = await tick(out, order).expect(409);
      expect(res.body.code).toBe('TYRE_SET_STATE_CHANGED');
    });

    it('lets TECH list and tick, refuses ACCOUNTING with 403', async () => {
      await asRole('TECH', async () => {
        const res = await list({ date: MON }).expect(200);
        expect(res.body.items.length).toBeGreaterThan(0);
        await tick(setStored, orderMon).expect(200);
        const row = await tenantPrisma.tyreSetPreparation.findFirstOrThrow({
          where: { tyre_set_id: setStored, workshop_order_id: orderMon },
        });
        await untick(setStored, orderMon, row.prepared_at.toISOString()).expect(
          200,
        );
        await tick(setStored, orderMon).expect(200);
      });
      await asRole('ACCOUNTING', async () => {
        await list({ date: MON }).expect(403);
        await tick(setStored, orderMon).expect(403);
        await untick(setStored, orderMon, new Date(0).toISOString()).expect(
          403,
        );
      });
    });

    it('rejects a malformed date with 400', async () => {
      await list({ date: '07.12.2026' }).expect(400);
    });

    it('AUT-4198: cancelling or moving a prepared order lists "Zurück ins Regal" until it is done', async () => {
      const vehicle = await createPlateSearchVehicle('W-PREP-BACK');
      const set = await createStoredSet('Back to rack', {
        vehicle,
        bin: 'P-01',
      });
      const order = await createOrder({ vehicle });
      const read = (path: string, token = authToken) =>
        request(app.getHttpServer())
          .get(path)
          .set('Authorization', `Bearer ${token}`)
          .expect(200);
      const entry = async () => {
        const res = await list({ date: MON }).expect(200);
        return res.body.returns.find(
          (item: { tyreSetId: string }) => item.tyreSetId === set,
        );
      };
      const done = (preparedAt: string) =>
        request(app.getHttpServer())
          .delete(`/api/tyre-sets/${set}/preparations`)
          .query({
            workshopOrderId: order,
            expectedPreparedAt: preparedAt,
            returned: 'true',
          })
          .set('Authorization', `Bearer ${authToken}`);
      const update = (data: {
        status?: 'CANCELLED' | 'SCHEDULED';
        scheduled_start_at?: Date;
      }) => tenantPrisma.workshopOrder.update({ where: { id: order }, data });

      await tick(set, order).expect(200);
      expect(await entry()).toBeUndefined();
      const detail = await read(`/api/tyre-sets/${set}`);
      expect(detail.body.preparedSince).toEqual(expect.any(String));
      const hits = await read('/api/tyre-sets/search?q=W-PREP-BACK');
      expect(hits.body.data[0].preparedSince).toBe(detail.body.preparedSince);

      // Moved to the next day: the wheels go back and the new day shows the row as open.
      await update({ scheduled_start_at: viennaNine(TUE) });
      expect(await entry()).toMatchObject({
        reason: 'MOVED',
        binLabel: 'P-01',
        locationCode: 'TYRE-RACK',
      });
      const tue = await list({ date: TUE }).expect(200);
      expect(
        tue.body.items.find(
          (item: { tyreSetId: string }) => item.tyreSetId === set,
        ),
      ).toMatchObject({ prepared: false });

      await update({ status: 'CANCELLED' });
      const cancelled = await entry();
      expect(cancelled).toMatchObject({ reason: 'CANCELLED' });
      const other = await list({ date: MON }, otherAuthToken).expect(200);
      expect(JSON.stringify(other.body)).not.toContain(set);
      await asRole('ACCOUNTING', async () => {
        await done(cancelled.preparedAt).expect(403);
      });

      await done(cancelled.preparedAt).expect(200);
      expect(await entry()).toBeUndefined();
      const after = await read(`/api/tyre-sets/${set}`);
      expect(after.body.preparedSince).toBeUndefined();
      expect(after.body.returnedToShelfAt).toEqual(expect.any(String));
      const row = await tenantPrisma.tyreSetPreparation.findFirstOrThrow({
        where: { tyre_set_id: set, workshop_order_id: order },
      });
      expect(row.returned_at).not.toBeNull();
      expect(row.unprepared_by_user_id).toBe(userId);
    });

    it('AUT-4198: a finished order is listed, and placing the set closes its mark', async () => {
      const vehicle = await createPlateSearchVehicle('W-PREP-DONE');
      const set = await createStoredSet('Finished order', { vehicle });
      const order = await createOrder({ vehicle });
      await tick(set, order).expect(200);
      await tenantPrisma.workshopOrder.update({
        where: { id: order },
        data: { status: 'COMPLETED' },
      });

      const res = await list({ date: MON }).expect(200);
      expect(res.body.returns).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ tyreSetId: set, reason: 'FINISHED' }),
        ]),
      );

      await request(app.getHttpServer())
        .post(`/api/tyre-sets/${set}/check-out`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({})
        .expect(200);
      const mark = await tenantPrisma.tyreSetPreparation.findFirstOrThrow({
        where: { tyre_set_id: set, workshop_order_id: order },
      });
      expect(mark.unprepared_at).not.toBeNull();
      expect(mark.returned_at).toBeNull();
    });

    it('reads 50 rows with a constant number of statements', async () => {
      const bulkVehicles = await Promise.all(
        Array.from({ length: 49 }, (_, index) =>
          createPlateSearchVehicle(`W-BULK-${index}`),
        ),
      );
      for (const vehicle of bulkVehicles) {
        await createStoredSet(`Bulk ${vehicle}`, { vehicle });
        await createOrder({ vehicle, scheduledStartAt: viennaNine(TUE) });
      }
      const statements = await countDbStatements(async () => {
        const res = await list({ date: TUE }).expect(200);
        expect(res.body.items.length).toBeGreaterThanOrEqual(49);
      });
      // AUT-4163 reads the order tasks and the tyre change type once each.
      // AUT-4198 adds the return list: prepared marks with their relations and the placing events.
      // AUT-869: sign-in and the permission check each read the member's role assignments and their roles.
      expect(statements).toBeLessThanOrEqual(37);
    });
  });

  describe('bin occupancy (AUT-2095)', () => {
    let rackId: string;

    const occupancy = (query: string, token = authToken) =>
      request(app.getHttpServer())
        .get(`/api/tyre-sets/bin-occupancy?${query}`)
        .set('Authorization', `Bearer ${token}`);

    const store = async (binLabel: string, label: string) => {
      const created = await request(app.getHttpServer())
        .post('/api/tyre-sets')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          customerId,
          label,
          season: 'WINTER',
          locationId: rackId,
          binLabel,
        })
        .expect(201);
      return created.body as { id: string; number: string };
    };

    beforeAll(async () => {
      rackId = (
        await tenantPrisma.storageLocation.create({
          data: {
            tenant_id: tenantId,
            site_id: siteId,
            code: 'OCC-RACK',
            name: 'Occupancy rack',
            type: 'customer_storage',
          },
        })
      ).id;
    });

    it('WHEN a bin is free THEN no occupant and R-01 is suggested', async () => {
      const res = await occupancy(`locationId=${rackId}&binLabel=r-01`).expect(
        200,
      );
      expect(res.body).toEqual({ occupants: [], suggestedBinLabel: 'R-01' });
    });

    it('WHEN a set is stored in R-01 THEN the bin reports it and suggests the next free bin', async () => {
      const first = await store('R-01', 'Occupancy first');
      const res = await occupancy(
        `locationId=${rackId}&binLabel=%20r-01`,
      ).expect(200);
      expect(res.body.occupants).toEqual([
        {
          id: first.id,
          number: first.number,
          customerName: expect.any(String),
        },
      ]);
      expect(res.body.suggestedBinLabel).toBe('R-02');
    });

    it('WHEN the set itself is excluded THEN it does not block its own bin', async () => {
      const first = await store('R-05', 'Occupancy own');
      const res = await occupancy(
        `locationId=${rackId}&binLabel=R-05&excludeSetId=${first.id}`,
      ).expect(200);
      expect(res.body.occupants).toEqual([]);
    });

    it('WHEN a set left the rack THEN its bin counts as free again', async () => {
      const gone = await store('R-07', 'Occupancy gone');
      await setAction(gone.id, 'check-out', {}).expect(200);
      const res = await occupancy(`locationId=${rackId}&binLabel=R-07`).expect(
        200,
      );
      expect(res.body.occupants).toEqual([]);
    });

    it('WHEN another tenant asks THEN it sees no occupants', async () => {
      const res = await occupancy(
        `locationId=${rackId}&binLabel=R-01`,
        otherAuthToken,
      ).expect(200);
      expect(res.body.occupants).toEqual([]);
    });

    it('rejects a missing rack with 400', async () => {
      await occupancy('binLabel=R-01').expect(400);
    });

    it.each(['ACCOUNTING'] as const)('returns 403 for %s', async (role) => {
      await tenantPrisma.tenantMember.updateMany({
        where: { tenant_id: tenantId, user_id: userId },
        data: { role },
      });
      try {
        await occupancy(`locationId=${rackId}&binLabel=R-01`).expect(403);
      } finally {
        await tenantPrisma.tenantMember.updateMany({
          where: { tenant_id: tenantId, user_id: userId },
          data: { role: 'ADMIN' },
        });
      }
    });
  });

  describe('column sort (AUT-2092)', () => {
    let sortCustomerId: string;
    const inDays = (days: number) =>
      new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
    const sorted = (query: Record<string, string | number>) =>
      request(app.getHttpServer())
        .get('/api/tyre-sets')
        .query({ customerId: sortCustomerId, ...query })
        .set('Authorization', `Bearer ${authToken}`);
    const labelsOf = (body: { data: Array<{ label: string }> }) =>
      body.data.map((row) => row.label);

    async function seed(
      label: string,
      extra: {
        plannedSwapOn?: string;
        locationId?: string;
        binLabel?: string;
      } = {},
    ) {
      await tenantPrisma.tyreSet.create({
        data: {
          number: testTyreSetNumber(),
          tenant_id: tenantId,
          customer_id: sortCustomerId,
          site_id: siteId,
          label,
          season: 'WINTER',
          status: 'IN_STORAGE',
          planned_swap_on: extra.plannedSwapOn
            ? new Date(extra.plannedSwapOn)
            : null,
          location_id: extra.locationId ?? null,
          bin_label: extra.binLabel ?? null,
        },
      });
    }

    beforeAll(async () => {
      sortCustomerId = (
        await tenantPrisma.customer.create({
          data: {
            tenant_id: tenantId,
            first_name: 'Sort',
            last_name: 'Customer',
            type: 'PRIVATE',
          },
        })
      ).id;
      // 7 dated sets in shuffled insert order plus 2 without a date.
      for (const [label, date] of [
        ['D-05', inDays(150)],
        ['D-02', inDays(60)],
        ['D-07', inDays(210)],
        ['D-01', inDays(30)],
        ['D-06', inDays(180)],
        ['D-03', inDays(90)],
        ['D-04', inDays(120)],
      ]) {
        await seed(label, { plannedSwapOn: date });
      }
      await seed('D-NONE-1');
      await seed('D-NONE-2');
      // Racks: TYRE-RACK-2 holds B1/A2, TYRE-RACK-3 holds A1; the rest have no rack.
      await seed('R-3-A1', { locationId: storageLocation3Id, binLabel: 'A1' });
      await seed('R-2-B1', { locationId: storageLocation2Id, binLabel: 'B1' });
      await seed('R-2-A2', { locationId: storageLocation2Id, binLabel: 'A2' });
      await seed('R-2-A1', { locationId: storageLocation2Id, binLabel: 'A1' });
      await seed('R-NONE', { binLabel: 'A1' });
    });

    it('WHEN plannedSwapOn is sorted asc THEN all pages are ordered, undated last', async () => {
      const dated = ['D-01', 'D-02', 'D-03', 'D-04', 'D-05', 'D-06', 'D-07'];
      const page1 = await sorted({
        sortField: 'plannedSwapOn',
        sortDirection: 'asc',
        pageSize: 5,
        page: 1,
      }).expect(200);
      const page2 = await sorted({
        sortField: 'plannedSwapOn',
        sortDirection: 'asc',
        pageSize: 5,
        page: 2,
      }).expect(200);
      expect(labelsOf(page1.body)).toEqual(dated.slice(0, 5));
      expect(labelsOf(page2.body).slice(0, 2)).toEqual(dated.slice(5));
      expect(page1.body.meta.total).toBe(14);
    });

    it('WHEN plannedSwapOn is sorted desc THEN dates descend across pages', async () => {
      const page1 = await sorted({
        sortField: 'plannedSwapOn',
        sortDirection: 'desc',
        pageSize: 5,
        page: 1,
      }).expect(200);
      const page2 = await sorted({
        sortField: 'plannedSwapOn',
        sortDirection: 'desc',
        pageSize: 5,
        page: 2,
      }).expect(200);
      const dated = [...page1.body.data, ...page2.body.data]
        .filter((row: { plannedSwapOn: string | null }) => row.plannedSwapOn)
        .map((row: { label: string }) => row.label);
      expect(dated).toEqual([
        'D-07',
        'D-06',
        'D-05',
        'D-04',
        'D-03',
        'D-02',
        'D-01',
      ]);
    });

    it('WHEN binLabel is sorted asc THEN rack comes first, then bin, no rack last', async () => {
      const res = await sorted({
        sortField: 'binLabel',
        sortDirection: 'asc',
        pageSize: 100,
      }).expect(200);
      const racked = labelsOf(res.body).filter((label: string) =>
        label.startsWith('R-'),
      );
      expect(racked).toEqual([
        'R-2-A1',
        'R-2-A2',
        'R-2-B1',
        'R-3-A1',
        'R-NONE',
      ]);
    });

    it('WHEN binLabel is sorted desc THEN racked sets run in reverse order', async () => {
      const res = await sorted({
        sortField: 'binLabel',
        sortDirection: 'desc',
        pageSize: 100,
      }).expect(200);
      const racked = labelsOf(res.body).filter(
        (label: string) => label.startsWith('R-') && label !== 'R-NONE',
      );
      expect(racked).toEqual(['R-3-A1', 'R-2-B1', 'R-2-A2', 'R-2-A1']);
    });

    it('WHEN sortField is unknown THEN the list answers 400', async () => {
      const res = await sorted({ sortField: 'tenant_id' }).expect(400);
      expect(JSON.stringify(res.body)).toContain('sortField');
    });
  });

  describe('storage fee on the order (AUT-2099)', () => {
    const bearer = () => `Bearer ${authToken}`;

    async function putFee(fee: Record<string, unknown>) {
      const current = await request(app.getHttpServer())
        .get('/api/tyre-sets/settings')
        .set('Authorization', bearer())
        .expect(200);
      const {
        summerSwapMonth,
        summerSwapDay,
        winterSwapMonth,
        winterSwapDay,
        dueForSwapDays,
      } = current.body;
      return request(app.getHttpServer())
        .put('/api/tyre-sets/settings')
        .set('Authorization', bearer())
        .send({
          summerSwapMonth,
          summerSwapDay,
          winterSwapMonth,
          winterSwapDay,
          dueForSwapDays,
          ...fee,
        });
    }

    afterEach(async () => {
      app.get(TyreStorageClock).setOverride(null);
      await putFee({ storageFeeCents: null, storageFeeDescription: null });
    });

    it('puts one EINL fee line on the open order, stores the season and keeps the set out of "Gebühr offen"', async () => {
      // The summer swap day is today and the winter one half a year later, so the dates follow the clock.
      const today = new Date();
      const winterStart = new Date(today.getTime() + 182 * 86_400_000);
      const saved = await putFee({
        summerSwapMonth: today.getUTCMonth() + 1,
        summerSwapDay: today.getUTCDate(),
        winterSwapMonth: winterStart.getUTCMonth() + 1,
        winterSwapDay: winterStart.getUTCDate(),
        dueForSwapDays: 14,
        storageFeeCents: 4500,
        storageFeeDescription: 'Einlagerung Winterräder',
      });
      expect(saved.status).toBe(200);
      const order = await tenantPrisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          vehicle_id: vehicleId,
          order_number: `WO-FEE-${randomUUID().slice(0, 8)}`,
          odometer: 100,
          fuel_level: 50,
        },
      });
      const created = await request(app.getHttpServer())
        .post('/api/tyre-sets')
        .set('Authorization', bearer())
        .send({
          customerId,
          vehicleId,
          label: 'Fee winter set',
          season: 'WINTER',
        })
        .expect(201);
      const setId: string = created.body.id;
      const feeOpenIds = async () =>
        (
          await request(app.getHttpServer())
            .get('/api/tyre-sets')
            .query({ feeOpen: 'true', pageSize: 100 })
            .set('Authorization', bearer())
            .expect(200)
        ).body.data.map((row: { id: string }) => row.id);

      const checkIn = (billStorageFee: boolean) =>
        request(app.getHttpServer())
          .post(`/api/tyre-sets/${setId}/check-in`)
          .set('Authorization', bearer())
          .send({
            locationId: storageLocationId,
            workshopOrderId: order.id,
            billStorageFee,
          });
      const feeLines = () =>
        tenantPrisma.workshopTaskLineItem.findMany({
          where: {
            tenant_id: tenantId,
            item_no: 'EINL',
            workshop_task: { workshop_order_id: order.id },
          },
        });

      const res = await checkIn(true).expect(200);
      expect(res.body.storageFeePeriod).toMatch(/^\d{4}-S$/);
      const lines = await feeLines();
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({
        type: 'FEE',
        description: expect.stringMatching(
          /^Einlagerung Winterräder, Sommer \d{4}$/,
        ),
      });
      // AUT-4195: the order had no task, so the fee brought its own.
      expect(
        await tenantPrisma.workshopTask.findMany({
          where: { tenant_id: tenantId, workshop_order_id: order.id },
          select: { title: true },
        }),
      ).toEqual([{ title: 'Reifeneinlagerung' }]);
      expect(Number(lines[0].unit_price)).toBe(45);
      expect(Number(lines[0].quantity)).toBe(1);
      expect(await feeOpenIds()).not.toContain(setId);

      await request(app.getHttpServer())
        .post(`/api/tyre-sets/${setId}/check-out`)
        .set('Authorization', bearer())
        .send({})
        .expect(200);
      const second = await checkIn(true).expect(409);
      expect(second.body.code).toBe('TYRE_FEE_ALREADY_BILLED');
      expect(await feeLines()).toHaveLength(1);
      // Back in storage without a second fee: the set stays billed for this season.
      await checkIn(false).expect(200);
      expect(await feeLines()).toHaveLength(1);
      expect(await feeOpenIds()).not.toContain(setId);

      app
        .get(TyreStorageClock)
        .setOverride(new Date(today.getTime() + 230 * 86_400_000));
      expect(await feeOpenIds()).toContain(setId);
    });

    it('AUT-4694: a billed stay stays closed until 6 weeks after the next swap day, whatever the reminder window', async () => {
      const clock = app.get(TyreStorageClock);
      const saved = await putFee({
        summerSwapMonth: 3,
        summerSwapDay: 1,
        winterSwapMonth: 10,
        winterSwapDay: 1,
        dueForSwapDays: 60,
        storageFeeCents: 4500,
        storageFeeDescription: 'Einlagerung',
        storageFeeGraceWeeks: 6,
      });
      expect(saved.status).toBe(200);
      expect(saved.body.storageFeeGraceWeeks).toBe(6);
      const order = await tenantPrisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          vehicle_id: vehicleId,
          order_number: `WO-FEE-${randomUUID().slice(0, 8)}`,
          odometer: 100,
          fuel_level: 50,
        },
      });
      // Every instant comes from the injected clock: summer wheels taken in at the winter swap.
      const year = new Date().getUTCFullYear() + 5;
      const at = (inYear: number, month: number, day: number) =>
        new Date(Date.UTC(inYear, month - 1, day, 10));
      clock.setOverride(at(year, 10, 20));
      const setId: string = (
        await request(app.getHttpServer())
          .post('/api/tyre-sets')
          .set('Authorization', bearer())
          .send({
            customerId,
            vehicleId,
            label: 'Stay set',
            season: 'SUMMER',
            locationId: storageLocationId,
            workshopOrderId: order.id,
            billStorageFee: true,
          })
          .expect(201)
      ).body.id;
      const read = async () =>
        (
          await request(app.getHttpServer())
            .get(`/api/tyre-sets/${setId}`)
            .set('Authorization', bearer())
            .expect(200)
        ).body;
      // The web list pages by cursor; both lists have to agree.
      const scopeContext = (
        await request(app.getHttpServer())
          .post('/api/auth/scope-context')
          .set('Authorization', bearer())
          .send({})
          .expect(200)
      ).body.scopeContext as string;
      const listed = async () => {
        const [offset, cursor] = await Promise.all(
          [{ pageSize: 100 }, { pagination: 'cursor', limit: 100 }].map(
            (paging) =>
              request(app.getHttpServer())
                .get('/api/tyre-sets')
                .query({ feeOpen: 'true', ...paging })
                .set('Authorization', bearer())
                .set(SCOPE_CONTEXT_HEADER, scopeContext)
                .expect(200),
          ),
        );
        const has = (res: { body: { data: Array<{ id: string }> } }) =>
          res.body.data.some((row) => row.id === setId);
        expect(has(cursor)).toBe(has(offset));
        return has(offset);
      };
      expect((await read()).storageFeePeriod).toBe(`${year}-W`);

      clock.setOverride(at(year + 1, 4, 11));
      expect((await read()).storageFeeOpen).toBe(false);
      expect(await listed()).toBe(false);

      clock.setOverride(at(year + 1, 4, 12));
      expect((await read()).storageFeeOpen).toBe(true);
      expect(await listed()).toBe(true);
      await request(app.getHttpServer())
        .post(`/api/tyre-sets/${setId}/storage-fee`)
        .set('Authorization', bearer())
        .send({ workshopOrderId: order.id })
        .expect(200);
      expect((await read()).storageFeePeriod).toBe(`${year + 1}-S`);
      expect(await listed()).toBe(false);
    });

    describe('billing a stored set afterwards (AUT-4159)', () => {
      beforeEach(async () => {
        const saved = await putFee({
          storageFeeCents: 4500,
          storageFeeDescription: 'Einlagerung',
        });
        expect(saved.status).toBe(200);
      });

      const createOrder = () =>
        tenantPrisma.workshopOrder.create({
          data: {
            tenant_id: tenantId,
            site_id: siteId,
            vehicle_id: vehicleId,
            order_number: `WO-FEE-${randomUUID().slice(0, 8)}`,
            odometer: 100,
            fuel_level: 50,
          },
        });
      const createStoredSet = async (label: string): Promise<string> =>
        (
          await request(app.getHttpServer())
            .post('/api/tyre-sets')
            .set('Authorization', bearer())
            .send({
              customerId,
              vehicleId,
              label,
              season: 'WINTER',
              locationId: storageLocationId,
            })
            .expect(201)
        ).body.id;
      const bill = (setId: string, workshopOrderId: string, token = bearer()) =>
        request(app.getHttpServer())
          .post(`/api/tyre-sets/${setId}/storage-fee`)
          .set('Authorization', token)
          .send({ workshopOrderId });
      const feeLines = (orderId: string) =>
        tenantPrisma.workshopTaskLineItem.findMany({
          where: {
            tenant_id: tenantId,
            item_no: 'EINL',
            workshop_task: { workshop_order_id: orderId },
          },
        });
      const isFeeOpen = async (setId: string) =>
        (
          await request(app.getHttpServer())
            .get('/api/tyre-sets')
            .query({ feeOpen: 'true', pageSize: 100 })
            .set('Authorization', bearer())
            .expect(200)
        ).body.data.some((row: { id: string }) => row.id === setId);
      const billedPeriod = async (setId: string): Promise<string | null> =>
        (
          await request(app.getHttpServer())
            .get(`/api/tyre-sets/${setId}`)
            .set('Authorization', bearer())
            .expect(200)
        ).body.storageFeePeriod;

      it('opens the fee again when the order is cancelled and bills it onto a new one', async () => {
        const setId = await createStoredSet('Cancelled order');
        const order = await createOrder();
        expect(await isFeeOpen(setId)).toBe(true);
        await bill(setId, order.id).expect(200);
        expect(await isFeeOpen(setId)).toBe(false);

        await request(app.getHttpServer())
          .post(`/api/workshop/orders/${order.id}/cancel`)
          .set('Authorization', bearer())
          .send({ reason: 'DUPLICATE' })
          .expect(200);

        expect(await isFeeOpen(setId)).toBe(true);
        expect(await billedPeriod(setId)).toBeNull();
        await bill(setId, order.id).expect(422);
        const next = await createOrder();
        await bill(setId, next.id).expect(200);
        expect(await feeLines(next.id)).toHaveLength(1);
        expect(await isFeeOpen(setId)).toBe(false);
      });

      it('opens the fee again when the line or its task is deleted', async () => {
        const setId = await createStoredSet('Deleted line');
        const order = await createOrder();
        await bill(setId, order.id).expect(200);
        const [line] = await feeLines(order.id);

        await request(app.getHttpServer())
          .patch(
            `/api/workshop/orders/${order.id}/tasks/${line.workshop_task_id}/line-items`,
          )
          .set('Authorization', bearer())
          .send({ items: [], expectedLineItemsVersion: 1 })
          .expect(200);
        expect(await isFeeOpen(setId)).toBe(true);

        await bill(setId, order.id).expect(200);
        await request(app.getHttpServer())
          .delete(
            `/api/workshop/orders/${order.id}/tasks/${line.workshop_task_id}`,
          )
          .set('Authorization', bearer())
          .expect(200);
        expect(await isFeeOpen(setId)).toBe(true);
      });

      const addTask = (
        workshopOrderId: string,
        title: string,
        sequence: number,
        cost_bearer: 'CUSTOMER' | 'WARRANTY' = 'CUSTOMER',
      ) =>
        tenantPrisma.workshopTask.create({
          data: {
            tenant_id: tenantId,
            workshop_order_id: workshopOrderId,
            title,
            sequence,
            cost_bearer,
          },
        });

      it('AUT-4629: WHEN a warranty task comes first and a wheel change second THEN the customer pays the fee on the wheel change', async () => {
        const setId = await createStoredSet('Warranty and wheel change');
        const order = await createOrder();
        await addTask(order.id, 'Getriebe', 1, 'WARRANTY');
        const wheels = await addTask(order.id, 'Radwechsel', 2);

        await bill(setId, order.id).expect(200);

        expect(await feeLines(order.id)).toEqual([
          expect.objectContaining({
            workshop_task_id: wheels.id,
            cost_bearer: 'CUSTOMER',
          }),
        ]);
      });

      it('AUT-4629: WHEN the order has only a warranty task THEN an own task takes the fee and removing it reopens the fee', async () => {
        const setId = await createStoredSet('Warranty only');
        const order = await createOrder();
        const warranty = await addTask(order.id, 'Getriebe', 1, 'WARRANTY');

        await bill(setId, order.id).expect(200);

        const [line] = await feeLines(order.id);
        expect(line.cost_bearer).toBe('CUSTOMER');
        expect(line.workshop_task_id).not.toBe(warranty.id);
        const own = await tenantPrisma.workshopTask.findFirstOrThrow({
          where: { tenant_id: tenantId, id: line.workshop_task_id },
        });
        expect(own).toMatchObject({
          title: 'Reifeneinlagerung',
          cost_bearer: 'CUSTOMER',
          sequence: 2,
        });

        await request(app.getHttpServer())
          .delete(`/api/workshop/orders/${order.id}/tasks/${own.id}`)
          .set('Authorization', bearer())
          .expect(200);
        expect(await isFeeOpen(setId)).toBe(true);
      });

      it('writes one fee line for two parallel requests (double click)', async () => {
        const setId = await createStoredSet('Double click');
        const order = await createOrder();

        const results = await Promise.all([
          bill(setId, order.id),
          bill(setId, order.id),
        ]);

        expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
        expect(await feeLines(order.id)).toHaveLength(1);
      });

      it('refuses TECH (403), another tenant (404) and a set not in storage (422)', async () => {
        const setId = await createStoredSet('Role gate');
        const order = await createOrder();
        await tenantPrisma.tenantMember.updateMany({
          where: { tenant_id: tenantId, user_id: userId },
          data: { role: 'TECH' },
        });
        try {
          await bill(setId, order.id).expect(403);
        } finally {
          await tenantPrisma.tenantMember.updateMany({
            where: { tenant_id: tenantId, user_id: userId },
            data: { role: 'ADMIN' },
          });
        }
        await bill(setId, order.id, `Bearer ${otherAuthToken}`).expect(404);
        await request(app.getHttpServer())
          .post(`/api/tyre-sets/${setId}/check-out`)
          .set('Authorization', bearer())
          .send({})
          .expect(200);
        await bill(setId, order.id).expect(422);
        expect(await feeLines(order.id)).toHaveLength(0);
      });

      it('links sets billed before the migration to their line and leaves lost lines open', async () => {
        const order = await createOrder();
        const kept = await createStoredSet('Billed before');
        const lost = await createStoredSet('Line removed before');
        for (const setId of [kept, lost]) {
          await request(app.getHttpServer())
            .post(`/api/tyre-sets/${setId}/check-out`)
            .set('Authorization', bearer())
            .send({})
            .expect(200);
        }
        const checkInWithFee = (setId: string, workshopOrderId: string) =>
          request(app.getHttpServer())
            .post(`/api/tyre-sets/${setId}/check-in`)
            .set('Authorization', bearer())
            .send({
              locationId: storageLocationId,
              workshopOrderId,
              billStorageFee: true,
            })
            .expect(200);
        const lostOrder = await createOrder();
        await checkInWithFee(kept, order.id);
        await checkInWithFee(lost, lostOrder.id);
        await tenantPrisma.workshopTaskLineItem.deleteMany({
          where: {
            tenant_id: tenantId,
            workshop_task: { workshop_order_id: lostOrder.id },
          },
        });
        await tenantPrisma.tyreSet.updateMany({
          where: { tenant_id: tenantId, id: { in: [kept, lost] } },
          data: { storage_fee_line_item_id: null },
        });

        const backfill = readFileSync(FEE_LINE_MIGRATION, 'utf8');
        await prisma.$executeRawUnsafe(
          backfill.slice(backfill.indexOf('UPDATE "tyre_sets"')),
        );

        expect(await isFeeOpen(kept)).toBe(false);
        expect(await isFeeOpen(lost)).toBe(true);
      });
    });

    it('AUT-4158: a save from before the fee gets the version conflict and keeps the fee line', async () => {
      expect(
        (
          await putFee({
            storageFeeCents: 3900,
            storageFeeDescription: 'Einlagerung',
          })
        ).status,
      ).toBe(200);
      const order = await tenantPrisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          vehicle_id: vehicleId,
          order_number: `WO-FEE-${randomUUID().slice(0, 8)}`,
          odometer: 100,
          fuel_level: 50,
          tasks: { create: { tenant_id: tenantId, title: 'Radwechsel' } },
        },
        include: { tasks: true },
      });
      const task = order.tasks[0];
      await request(app.getHttpServer())
        .post('/api/tyre-sets')
        .set('Authorization', bearer())
        .send({
          customerId,
          vehicleId,
          label: 'Stale editor set',
          season: 'WINTER',
          locationId: storageLocationId,
          workshopOrderId: order.id,
          billStorageFee: true,
        })
        .expect(201);
      const saveLines = (expectedLineItemsVersion: number) =>
        request(app.getHttpServer())
          .patch(`/api/workshop/orders/${order.id}/tasks/${task.id}/line-items`)
          .set('Authorization', bearer())
          .send({
            expectedLineItemsVersion,
            items: [
              {
                type: 'LABOR',
                itemNo: 'AW',
                description: 'Radwechsel',
                qty: 1,
                unitPrice: 20,
              },
            ],
          });

      const stale = await saveLines(0).expect(409);
      expect(stale.body.code).toBe('WORKSHOP_LINE_ITEMS_VERSION_CONFLICT');
      expect(
        await tenantPrisma.workshopTaskLineItem.findMany({
          where: { tenant_id: tenantId, workshop_task_id: task.id },
          select: { item_no: true },
        }),
      ).toEqual([{ item_no: 'EINL' }]);
      const after = await tenantPrisma.workshopTask.findFirstOrThrow({
        where: { id: task.id, tenant_id: tenantId },
        select: { line_items_version: true },
      });
      expect(after.line_items_version).toBe(1);
    });

    it('stores a measured set with its fee without holding the site while the order is worked on', async () => {
      const saved = await putFee({
        storageFeeCents: 3900,
        storageFeeDescription: 'Einlagerung',
      });
      expect(saved.status).toBe(200);
      const order = await tenantPrisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          vehicle_id: vehicleId,
          order_number: `WO-FEE-${randomUUID().slice(0, 8)}`,
          odometer: 100,
          fuel_level: 50,
          tasks: { create: { tenant_id: tenantId, title: 'Radwechsel' } },
        },
      });
      const created = await request(app.getHttpServer())
        .post('/api/tyre-sets')
        .set('Authorization', bearer())
        .send({ customerId, vehicleId, label: 'Lock set', season: 'WINTER' })
        .expect(201);

      const response = await sendWhileWorkHoldsTask(
        { prisma, tenantPrisma, tenantId, workshopOrderId: order.id },
        () =>
          setAction(created.body.id, 'check-in', {
            locationId: storageLocationId,
            workshopOrderId: order.id,
            billStorageFee: true,
            wheels: ['FL', 'FR', 'RL', 'RR'].map((position) =>
              wheelAt(position, 6),
            ),
          }),
      );

      expect(response.status).toBe(200);
      expect(
        await tenantPrisma.workshopTaskLineItem.count({
          where: {
            tenant_id: tenantId,
            item_no: 'EINL',
            workshop_task: { workshop_order_id: order.id },
          },
        }),
      ).toBe(1);
    });

    it('refuses to bill without a fee setting or an order (422) and writes nothing', async () => {
      const created = await request(app.getHttpServer())
        .post('/api/tyre-sets')
        .set('Authorization', bearer())
        .send({ customerId, vehicleId, label: 'No fee set', season: 'WINTER' })
        .expect(201);
      await request(app.getHttpServer())
        .post(`/api/tyre-sets/${created.body.id}/check-in`)
        .set('Authorization', bearer())
        .send({ locationId: storageLocationId, billStorageFee: true })
        .expect(422);
      const stored = await tenantPrisma.tyreSet.findFirstOrThrow({
        where: { id: created.body.id },
        select: { status: true, storage_fee_period: true },
      });
      expect(stored).toEqual({ status: 'NEW', storage_fee_period: null });
    });
  });

  describe('AUT-4160: POST /tyre-sets/swap books both steps or neither', () => {
    const post = (body: Record<string, unknown>, key = randomUUID()) =>
      request(app.getHttpServer())
        .post('/api/tyre-sets/swap')
        .set('Authorization', `Bearer ${authToken}`)
        .set('Idempotency-Key', key)
        .send(body);

    async function createOrder() {
      return tenantPrisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          vehicle_id: vehicleId,
          order_number: `WO-SWAP-${randomUUID().slice(0, 8)}`,
          odometer: 88000,
          fuel_level: 50,
        },
      });
    }

    async function createSet(label: string, locationId?: string) {
      const res = await request(app.getHttpServer())
        .post('/api/tyre-sets')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          customerId,
          vehicleId,
          label,
          season: 'WINTER',
          // The fixtures of this block share a bin (AUT-4187).
          ...(locationId
            ? { locationId, binLabel: 'A3', confirmOccupiedBin: true }
            : {}),
        })
        .expect(201);
      return res.body.id as string;
    }

    it('AUT-4164: stores the rim type of the removed set, known or new', async () => {
      const order = await createOrder();
      const shared = {
        workshopOrderId: order.id,
        locationId: storageLocationId,
      };
      const known = await post({
        ...shared,
        outgoingId: await createSet('Rim out', storageLocationId),
        incomingId: await createSet('Rim in'),
        rimType: 'STEEL',
      }).expect(200);
      expect(known.body.rimType).toBe('STEEL');

      const created = await post({
        ...shared,
        outgoingId: known.body.id,
        newSet: { customerId, vehicleId, label: 'Rim new', season: 'SUMMER' },
        rimType: 'ALLOY',
      }).expect(200);
      expect(created.body.rimType).toBe('ALLOY');
    });

    async function ledger(tyreSetId: string) {
      const set = await tenantPrisma.tyreSet.findFirstOrThrow({
        where: { id: tyreSetId, tenant_id: tenantId },
        select: {
          status: true,
          location_id: true,
          bin_label: true,
          events: { orderBy: { occurred_at: 'asc' } },
        },
      });
      return {
        status: set.status,
        locationId: set.location_id,
        binLabel: set.bin_label,
        events: set.events.map((event) => event.event_type),
      };
    }

    const newSet = () => ({
      customerId,
      vehicleId,
      label: `Removed ${randomUUID().slice(0, 8)}`,
      season: 'SUMMER',
      tyreCount: 4,
    });

    it('hands out the stored set and creates the removed one once, also on a repeat', async () => {
      const outgoingId = await createSet('Swap out new', storageLocationId);
      const order = await createOrder();
      const body = {
        workshopOrderId: order.id,
        outgoingId,
        locationId: storageLocationId,
        binLabel: 'a3',
        confirmOccupiedBin: true,
        odometer: 88000,
        newSet: newSet(),
      };
      const key = randomUUID();
      const first = await post(body, key).expect(200);
      const repeat = await post(body, key).expect(200);
      expect(repeat.body.id).toBe(first.body.id);
      expect(await ledger(outgoingId)).toMatchObject({
        status: 'ON_VEHICLE',
        events: ['CHECK_IN', 'CHECK_OUT'],
      });
      expect(await ledger(first.body.id as string)).toEqual({
        status: 'IN_STORAGE',
        locationId: storageLocationId,
        binLabel: 'A3',
        events: ['CHECK_IN'],
      });
      const changed = await post({ ...body, odometer: 88001 }, key).expect(409);
      expect(changed.body.code).toBe('TYRE_SET_IDEMPOTENCY_CONFLICT');
    });

    it('checks a known removed set in, and a repeat books nothing again', async () => {
      const outgoingId = await createSet('Swap out known', storageLocationId);
      const incomingId = await createSet('Swap in known');
      const order = await createOrder();
      const body = {
        workshopOrderId: order.id,
        outgoingId,
        incomingId,
        locationId: storageLocation2Id,
        binLabel: 'B1',
        confirmOccupiedBin: true,
        odometer: 88000,
      };
      await post(body).expect(200);
      await post(body).expect(200);
      expect((await ledger(outgoingId)).events).toEqual([
        'CHECK_IN',
        'CHECK_OUT',
      ]);
      expect(await ledger(incomingId)).toEqual({
        status: 'IN_STORAGE',
        locationId: storageLocation2Id,
        binLabel: 'B1',
        events: ['CHECK_IN'],
      });
    });

    it('keeps the stored set in storage when the second step fails', async () => {
      const outgoingId = await createSet('Swap rollback', storageLocationId);
      const storedId = await createSet('Already stored', storageLocation2Id);
      const order = await createOrder();
      await post({
        workshopOrderId: order.id,
        outgoingId,
        incomingId: storedId,
        locationId: storageLocationId,
      }).expect(409);
      expect(await ledger(outgoingId)).toMatchObject({
        status: 'IN_STORAGE',
        locationId: storageLocationId,
        events: ['CHECK_IN'],
      });
    });

    it('refuses foreign tenants, other sites, invalid bodies and TECH without writing', async () => {
      const outgoingId = await createSet('Swap scope', storageLocationId);
      const order = await createOrder();
      const body = {
        workshopOrderId: order.id,
        outgoingId,
        locationId: storageLocationId,
        newSet: newSet(),
      };
      await request(app.getHttpServer())
        .post('/api/tyre-sets/swap')
        .set('Authorization', `Bearer ${otherAuthToken}`)
        .send(body)
        .expect(404);
      await post({ ...body, locationId: otherSiteLocationId }).expect(422);
      await post({ ...body, incomingId: randomUUID() }).expect(400);
      await post({ ...body, newSet: undefined }).expect(400);
      await tenantPrisma.tenantMember.updateMany({
        where: { tenant_id: tenantId, user_id: userId },
        data: { role: 'TECH' },
      });
      try {
        await post(body).expect(403);
      } finally {
        await tenantPrisma.tenantMember.updateMany({
          where: { tenant_id: tenantId, user_id: userId },
          data: { role: 'ADMIN' },
        });
      }
      expect(await ledger(outgoingId)).toMatchObject({
        status: 'IN_STORAGE',
        events: ['CHECK_IN'],
      });
    });
  });

  describe('business customer names (AUT-4177)', () => {
    const LABEL = 'Company name';
    const withContact = 'Leitner Bau GmbH (Karin Leitner)';
    let rackId: string;
    const setIds: Record<string, string> = {};

    const get = (path: string) =>
      request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

    const namesSortedBy = async (direction: 'asc' | 'desc', page = 1) => {
      const res = await get(
        `/api/tyre-sets?search=${encodeURIComponent(LABEL)}&sortField=customerName&sortDirection=${direction}&pageSize=2&page=${page}`,
      );
      expect(res.body.meta.total).toBe(3);
      return res.body.data.map(
        (row: { customerName: string }) => row.customerName,
      );
    };

    beforeAll(async () => {
      rackId = (
        await tenantPrisma.storageLocation.create({
          data: {
            tenant_id: tenantId,
            site_id: siteId,
            code: 'COMPANY-RACK',
            name: 'Company rack',
            type: 'customer_storage',
          },
        })
      ).id;
      const customers = [
        ['K-01', 'COMPANY', 'Taxi Nord', '', ''],
        ['K-02', 'COMPANY', 'Leitner Bau GmbH', 'Karin', 'Leitner'],
        ['K-03', 'PRIVATE', null, 'Karin', 'Berger'],
      ] as const;
      for (const [bin, type, company, first, last] of customers) {
        const customer = await tenantPrisma.customer.create({
          data: {
            tenant_id: tenantId,
            type,
            company_name: company,
            first_name: first,
            last_name: last,
          },
        });
        const set = await request(app.getHttpServer())
          .post('/api/tyre-sets')
          .set('Authorization', `Bearer ${authToken}`)
          .send({
            customerId: customer.id,
            label: `${LABEL} ${bin}`,
            season: 'WINTER',
            locationId: rackId,
            binLabel: bin,
            // Due today on the server clock, so the set is in the due list and its CSV.
            plannedSwapOn: siteDay(new Date()),
          })
          .expect(201);
        setIds[bin] = set.body.id;
      }
    });

    it('WHEN a company has no contact person THEN list, detail and bin occupancy name the company', async () => {
      const detail = await get(`/api/tyre-sets/${setIds['K-01']}`);
      expect(detail.body.customerName).toBe('Taxi Nord');
      const list = await get('/api/tyre-sets?search=Taxi%20Nord');
      expect(list.body.data[0].customerName).toBe('Taxi Nord');
      const bin = await get(
        `/api/tyre-sets/bin-occupancy?locationId=${rackId}&binLabel=K-02`,
      );
      expect(bin.body.occupants[0].customerName).toBe(withContact);
    });

    it('WHEN the sets are due THEN due list and CSV name the company first', async () => {
      const due = await get('/api/tyre-sets/due-for-swap');
      const byId = new Map(
        due.body.data.map((row: { id: string; customerName: string }) => [
          row.id,
          row.customerName,
        ]),
      );
      expect(byId.get(setIds['K-01'])).toBe('Taxi Nord');
      expect(byId.get(setIds['K-02'])).toBe(withContact);
      const csv = await get('/api/tyre-sets/due-for-swap/export');
      expect(csv.text).toContain(`,${withContact},`);
      expect(csv.text).toContain(',Taxi Nord,');
    });

    it('WHEN sorting by customer THEN the displayed name orders all pages', async () => {
      await expect(namesSortedBy('asc')).resolves.toEqual([
        'Karin Berger',
        withContact,
      ]);
      await expect(namesSortedBy('asc', 2)).resolves.toEqual(['Taxi Nord']);
      await expect(namesSortedBy('desc')).resolves.toEqual([
        'Taxi Nord',
        withContact,
      ]);
    });

    it('WHEN a TECH reads a company set THEN no customer name is returned', async () => {
      await asTech(async () => {
        const detail = await get(`/api/tyre-sets/${setIds['K-02']}`);
        expect(detail.body).not.toHaveProperty('customerName');
        expect(JSON.stringify(detail.body)).not.toContain('Leitner');
      });
    });
  });
});
