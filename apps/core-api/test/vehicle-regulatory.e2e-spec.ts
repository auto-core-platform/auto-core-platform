import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import {
  VEHICLE_CO2_NEDC_OUT_OF_RANGE_CODE,
  VEHICLE_CO2_WLTP_OUT_OF_RANGE_CODE,
  VEHICLE_FIRST_REGISTRATION_DATE_FUTURE_CODE,
  VEHICLE_FIRST_REGISTRATION_DATE_INVALID_CODE,
  VEHICLE_NOVA_CLASS_INVALID_CODE,
} from '../src/vehicle/vehicle-regulatory.validation.js';
import { VEHICLE_YEAR_OUT_OF_RANGE_CODE } from '../src/vehicle/vehicle-year.validation.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Vehicle regulatory fields (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let authToken: string;
  let otherAuthToken: string;
  let vehicleId: string;
  let stockVehicleId: string;
  let siteId: string;
  let lotId: string;

  beforeAll(async () => {
    // AUT-2677: the production filter turns non-allowlisted codes into HTTP_400, so the CO2 codes are asserted as clients see them.
    app = await createE2eApp(undefined, { productionErrorFilter: true });

    basePrisma = app.get(PrismaService);
    const testTenant = await createTestTenant(basePrisma, 'vehicle-regulatory');
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authToken = createTestAuthToken(app.get(AuthService), testTenant);

    const otherTenant = await createTestTenant(
      basePrisma,
      'vehicle-regulatory-other',
    );
    otherAuthToken = createTestAuthToken(app.get(AuthService), otherTenant);

    const site = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    siteId = site.id;
    const lot = await prisma.storageLocation.findFirstOrThrow({
      where: { tenant_id: tenantId, site_id: siteId, type: 'vehicle_lot' },
    });
    lotId = lot.id;

    const stockVehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'BMW',
        model: 'X3',
        year: 2022,
        inventory_role: 'USED',
        stock_status: 'IN_STOCK',
        site_id: siteId,
        location_id: lotId,
        co2_wltp_g_km: 50,
      },
    });
    stockVehicleId = stockVehicle.id;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app);
  });

  it('creates, reads, and updates regulatory fields within tenant', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/vehicles')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        make: 'Mercedes-Benz',
        model: 'C 200',
        year: 2024,
        first_registration_date: '2024-03-15',
        co2_wltp_g_km: 142,
        co2_nedc_g_km: 128,
        typenschein_no: 'TS-AUT375',
        nova_class: 'STANDARD',
        emission_class: 'Euro 6d',
      })
      .expect(201);

    vehicleId = createRes.body.id;
    expect(createRes.body.first_registration_date).toBeTruthy();
    expect(createRes.body.co2_wltp_g_km).toBe(142);
    expect(createRes.body.typenschein_no).toBe('TS-AUT375');
    expect(createRes.body.nova_class).toBe('STANDARD');

    const getRes = await request(app.getHttpServer())
      .get(`/api/vehicles/${vehicleId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(getRes.body.co2_nedc_g_km).toBe(128);
    expect(getRes.body.emission_class).toBe('Euro 6d');

    await request(app.getHttpServer())
      .patch(`/api/vehicles/${vehicleId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ co2_wltp_g_km: 99 })
      .expect(200)
      .expect(({ body }) => {
        expect(body.co2_wltp_g_km).toBe(99);
      });

    const row = await prisma.vehicle.findFirst({
      where: { id: vehicleId, tenant_id: tenantId },
    });
    expect(row?.co2_wltp_g_km).toBe(99);
  });

  it('stores vehicle type, motor data, colour and national code within the tenant (AUT-3639)', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/vehicles')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        make: 'VW',
        model: 'ID.3',
        vehicle_type: 'CAR',
        fuel_type: 'ELECTRIC',
        power_kw: 150,
        color: ' Weiß ',
        national_code: '123456',
      })
      .expect(201);
    const url = `/api/vehicles/${created.body.id}`;

    await request(app.getHttpServer())
      .patch(url)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ power_kw: 170, expected_values: { power_kw: 150 } })
      .expect(200);
    await request(app.getHttpServer())
      .get(url)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          vehicle_type: 'CAR',
          fuel_type: 'ELECTRIC',
          power_kw: 170,
          color: 'Weiß',
          national_code: '123456',
        });
      });

    await request(app.getHttpServer())
      .patch(url)
      .set('Authorization', `Bearer ${otherAuthToken}`)
      .send({ color: 'Rot' })
      .expect(404);
  });

  it('creates a trailer without motor data and refuses unknown types and power with a code (AUT-3639)', async () => {
    await request(app.getHttpServer())
      .post('/api/vehicles')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ make: 'Humbaur', model: 'HA', vehicle_type: 'TRAILER' })
      .expect(201)
      .expect(({ body }) => {
        expect(body.vehicle_type).toBe('TRAILER');
        expect(body.fuel_type).toBeNull();
        expect(body.power_kw).toBeNull();
      });

    for (const [field, value, code] of [
      ['vehicle_type', 'BOAT', 'VEHICLE_TYPE_INVALID'],
      ['power_kw', -1, 'VEHICLE_POWER_KW_OUT_OF_RANGE'],
    ] as const) {
      await request(app.getHttpServer())
        .post('/api/vehicles')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ make: 'VW', model: 'Golf', [field]: value })
        .expect(400)
        .expect(({ body }) => {
          expect(JSON.stringify(body)).toContain(code);
        });
    }
  });

  it('rejects a build year after next year with a stable error code (AUT-1750)', async () => {
    const nextYear = new Date().getUTCFullYear() + 1;

    await request(app.getHttpServer())
      .post('/api/vehicles')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ make: 'Neg', model: 'Y2099', year: 2099 })
      .expect(400)
      .expect(({ body }) => {
        expect(body.code).toBe(VEHICLE_YEAR_OUT_OF_RANGE_CODE);
      });

    await request(app.getHttpServer())
      .post('/api/vehicles')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ make: 'Neg', model: 'Next', year: nextYear })
      .expect(201);
  });

  it('rejects invalid regulatory values with stable error codes', async () => {
    const future = new Date();
    future.setUTCFullYear(future.getUTCFullYear() + 2);
    const futureIso = future.toISOString().slice(0, 10);

    await request(app.getHttpServer())
      .post('/api/vehicles')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        make: 'Audi',
        model: 'A4',
        year: 2025,
        first_registration_date: futureIso,
      })
      .expect(400)
      .expect(({ body }) => {
        expect(body.code).toBe(VEHICLE_FIRST_REGISTRATION_DATE_FUTURE_CODE);
      });

    await request(app.getHttpServer())
      .post('/api/vehicles')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        make: 'Audi',
        model: 'A4',
        year: 2025,
        first_registration_date: 20240315,
      })
      .expect(400)
      .expect(({ body }) => {
        expect(body.code).toBe(VEHICLE_FIRST_REGISTRATION_DATE_INVALID_CODE);
      });

    await request(app.getHttpServer())
      .post('/api/vehicles')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        make: 'Audi',
        model: 'A4',
        year: 2025,
        first_registration_date: '2024-02-30',
      })
      .expect(400)
      .expect(({ body }) => {
        expect(body.code).toBe(VEHICLE_FIRST_REGISTRATION_DATE_INVALID_CODE);
      });

    await request(app.getHttpServer())
      .post('/api/vehicles')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        make: 'Audi',
        model: 'A4',
        year: 2025,
        co2_wltp_g_km: 900,
      })
      .expect(400)
      .expect(({ body }) => {
        expect(body.code).toBe(VEHICLE_CO2_WLTP_OUT_OF_RANGE_CODE);
      });

    await request(app.getHttpServer())
      .post('/api/vehicles')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        make: 'Audi',
        model: 'A4',
        year: 2025,
        co2_wltp_g_km: true,
      })
      .expect(400)
      .expect(({ body }) => {
        expect(body.code).toBe(VEHICLE_CO2_WLTP_OUT_OF_RANGE_CODE);
      });

    await request(app.getHttpServer())
      .post('/api/vehicles')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        make: 'Audi',
        model: 'A4',
        year: 2025,
        nova_class: 'BOGUS',
      })
      .expect(400)
      .expect(({ body }) => {
        expect(body.code).toBe(VEHICLE_NOVA_CLASS_INVALID_CODE);
      });
  });

  it.each([
    ['co2_wltp_g_km', VEHICLE_CO2_WLTP_OUT_OF_RANGE_CODE],
    ['co2_nedc_g_km', VEHICLE_CO2_NEDC_OUT_OF_RANGE_CODE],
  ])(
    'AUT-2677: returns the public code for an out-of-range %s on create and change',
    async (field, code) => {
      await request(app.getHttpServer())
        .post('/api/vehicles')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ make: 'Audi', model: 'A4', year: 2025, [field]: 900 })
        .expect(400)
        .expect(({ body }) => {
          expect(body.code).toBe(code);
        });

      await request(app.getHttpServer())
        .patch(`/api/vehicles/${vehicleId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ [field]: 900 })
        .expect(400)
        .expect(({ body }) => {
          expect(body.code).toBe(code);
        });

      await request(app.getHttpServer())
        .patch(`/api/vehicle-stock/${stockVehicleId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ [field]: 999 })
        .expect(400)
        .expect(({ body }) => {
          expect(body.code).toBe(code);
        });
    },
  );

  it('isolates vehicles by tenant on read and patch', async () => {
    await request(app.getHttpServer())
      .get(`/api/vehicles/${vehicleId}`)
      .set('Authorization', `Bearer ${otherAuthToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .patch(`/api/vehicles/${vehicleId}`)
      .set('Authorization', `Bearer ${otherAuthToken}`)
      .send({ co2_wltp_g_km: 1 })
      .expect(404);

    const row = await prisma.vehicle.findFirst({
      where: { id: vehicleId, tenant_id: tenantId },
    });
    expect(row?.co2_wltp_g_km).toBe(99);
  });

  it('leaves regulatory fields unchanged when patch omits them', async () => {
    await request(app.getHttpServer())
      .patch(`/api/vehicles/${vehicleId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ plate: 'W-REG-375' })
      .expect(200);

    const row = await prisma.vehicle.findFirst({
      where: { id: vehicleId, tenant_id: tenantId },
    });
    expect(row?.plate).toBe('W-REG-375');
    expect(row?.co2_wltp_g_km).toBe(99);
    expect(row?.typenschein_no).toBe('TS-AUT375');
  });

  it('patches regulatory fields on dealer stock vehicles', async () => {
    await request(app.getHttpServer())
      .patch(`/api/vehicle-stock/${stockVehicleId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        co2_wltp_g_km: 120,
        typenschein_no: 'STOCK-TS',
        nova_class: 'OTHER',
      })
      .expect(200)
      .expect(({ body }) => {
        expect(body.co2_wltp_g_km).toBe(120);
        expect(body.typenschein_no).toBe('STOCK-TS');
        expect(body.nova_class).toBe('OTHER');
      });

    await request(app.getHttpServer())
      .patch(`/api/vehicle-stock/${stockVehicleId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ co2_nedc_g_km: null, emission_class: null })
      .expect(200)
      .expect(({ body }) => {
        expect(body.co2_nedc_g_km).toBeNull();
        expect(body.emission_class).toBeNull();
      });

    await request(app.getHttpServer())
      .patch(`/api/vehicle-stock/${stockVehicleId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ co2_wltp_g_km: 999 })
      .expect(400)
      .expect(({ body }) => {
        expect(body.code).toBe(VEHICLE_CO2_WLTP_OUT_OF_RANGE_CODE);
      });

    await request(app.getHttpServer())
      .patch(`/api/vehicle-stock/${stockVehicleId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ mileage: 42_000 })
      .expect(200);

    const row = await prisma.vehicle.findFirst({
      where: { id: stockVehicleId, tenant_id: tenantId },
    });
    expect(row?.mileage).toBe(42_000);
    expect(row?.co2_wltp_g_km).toBe(120);
  });
});
