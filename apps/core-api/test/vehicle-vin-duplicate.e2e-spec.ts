import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(30000);

/** AUT-1747: a duplicate VIN answers VEHICLE_VIN_DUPLICATE naming the vehicle of the same tenant, never a bare 409. */
describe('Vehicle VIN already taken (e2e)', () => {
  let app: INestApplication;
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let tenantA: string;
  let tenantB: string;
  let tokenA: string;
  let tokenB: string;

  beforeAll(async () => {
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();

    const basePrisma = app.get<PrismaService>(PrismaService);
    const auth = app.get<AuthService>(AuthService);
    const a = await createTestTenant(basePrisma, 'aut1747a');
    const b = await createTestTenant(basePrisma, 'aut1747b');
    tenantA = a.tenantId;
    tenantB = b.tenantId;
    tokenA = createTestAuthToken(auth, a);
    tokenB = createTestAuthToken(auth, b);
    prismaA = createTenantAwarePrisma(basePrisma, tenantA);
    prismaB = createTenantAwarePrisma(basePrisma, tenantB);
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prismaA, tenantA);
    await cleanupTestTenantGraph(prismaB, tenantB);
    await teardownTestApp(app);
  });

  const post = (token: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post('/api/vehicles')
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const patch = (token: string, id: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .patch(`/api/vehicles/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const VIN = 'WVWZZZ1KZ8W123456';
  const golf = {
    make: 'VW',
    model: 'Golf VII',
    year: 2019,
    plate: 'W-12345AB',
  };

  it('refuses a second create with the same VIN, also in another spelling, and names the existing vehicle', async () => {
    const first = await post(tokenA, { ...golf, vin: VIN }).expect(201);

    const second = await post(tokenA, {
      make: 'Audi',
      model: 'A4',
      year: 2020,
      vin: 'wvw zzz 1kz 8w 123456',
    }).expect(409);

    expect(second.body.code).toBe('VEHICLE_VIN_DUPLICATE');
    expect(second.body.existingVehicleId).toBe(first.body.id);
    expect(second.body.existingVehicleLabel).toBe('VW Golf VII, W-12345AB');
  });

  it('refuses changing a vehicle to a VIN another vehicle holds', async () => {
    const holder = await post(tokenA, {
      make: 'Skoda',
      model: 'Octavia',
      year: 2018,
      vin: 'TMBZZZ5EZJ1234567',
    }).expect(201);
    const other = await post(tokenA, {
      make: 'Seat',
      model: 'Leon',
      year: 2017,
    }).expect(201);

    const response = await patch(tokenA, other.body.id as string, {
      vin: 'TMBZZZ5EZJ1234567',
    }).expect(409);

    expect(response.body.code).toBe('VEHICLE_VIN_DUPLICATE');
    expect(response.body.existingVehicleId).toBe(holder.body.id);
  });

  it('does not report a vehicle of another tenant: the same VIN is free there', async () => {
    const response = await post(tokenB, { ...golf, vin: VIN }).expect(201);
    expect(response.body.tenant_id).toBe(tenantB);
  });
});
