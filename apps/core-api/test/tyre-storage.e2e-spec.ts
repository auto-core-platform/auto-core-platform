import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { assertSetMatchesEventLedger } from '../src/tyre-storage/tyre-set-event.helpers.js';
import { evaluateTyreWheel } from '../src/tyre-measurement/tyre-evaluation.js';
import { TyreStorageClock } from '../src/tyre-storage/tyre-storage.clock.js';
import { normalizePlate } from '../src/vehicle/vehicle-plate.util.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { testTyreSetNumber } from './tyre-set-number-fixture.js';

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

    clock.setOverride(null);

    expect(createRes.body.plannedSwapOn).toBe('2027-10-01');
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

    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([200, 409]);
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
    await request(app.getHttpServer())
      .post(`/api/tyre-sets/${setId}/dispose`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({})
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
  ] as const)(
    'returns 403 for GET %s as %s',
    async (path, role) => {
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
    },
  );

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

  it('lets TECH inspect with readings but not check sets in or out', async () => {
    const created = await createMeasuredSet('TECH inspect', vehicleId);
    await tenantPrisma.tenantMember.updateMany({
      where: { tenant_id: tenantId, user_id: userId },
      data: { role: 'TECH' },
    });
    try {
      await setAction(created.id, 'check-in', {
        locationId: storageLocationId,
      }).expect(403);
      await setAction(created.id, 'check-out', {
        wheels: [wheelAt('FL', 5)],
      }).expect(403);
      const inspected = await setAction(created.id, 'inspect', {
        wheels: [wheelAt('FL', 5)],
      }).expect(200);
      expect(inspected.body.latestMeasurement.tyreSetId).toBe(created.id);
    } finally {
      await tenantPrisma.tenantMember.updateMany({
        where: { tenant_id: tenantId, user_id: userId },
        data: { role: 'ADMIN' },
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
        brand: 'Front brand',
        model: 'Alpin',
        dimension: '225/45 R17',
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
      expect(numberOf(second.body.number)).toBe(numberOf(first.body.number) + 1);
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
    ) =>
      tenantPrisma.tyreSet.create({
        data: {
          id,
          number: testTyreSetNumber(),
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
      const branchSet = await createSet('Resolve branch', branchSiteId);
      await tenantPrisma.siteMembership.create({
        data: { tenant_id: tenantId, user_id: userId, site_id: branchSiteId },
      });
      try {
        const res = await resolve(branchSet.id).expect(200);
        expect(res.body.siteId).toBe(branchSiteId);
        expect(res.body.siteName).toBe('Branch site');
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
});
