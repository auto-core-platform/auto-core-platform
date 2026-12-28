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

/** AUT-3642: retire with a reason, reactivate, and delete only what nothing hangs on. */
describe('Vehicle decommission and delete (e2e)', () => {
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
    const a = await createTestTenant(basePrisma, 'aut3642a');
    const b = await createTestTenant(basePrisma, 'aut3642b');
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

  const call = (
    method: 'get' | 'post' | 'delete',
    path: string,
    token = tokenA,
  ) =>
    request(app.getHttpServer())
      [method](`/api/vehicles${path}`)
      .set('Authorization', `Bearer ${token}`);

  const createVehicle = async (plate: string, customerId?: string) => {
    const response = await call('post', '')
      .send({
        make: 'VW',
        model: 'Golf',
        year: 2019,
        plate,
        ...(customerId ? { customer_id: customerId } : {}),
      })
      .expect(201);
    return response.body.id as string;
  };

  const listedIds = async (query: string) => {
    const response = await call('get', query).expect(200);
    return (response.body.data as { id: string }[]).map((row) => row.id);
  };

  it('hides a decommissioned vehicle from the list, shows it under the filter and brings it back', async () => {
    const id = await createVehicle('W-RET1');

    await call('post', `/${id}/decommission`)
      .send({ reason: 'SCRAPPED' })
      .expect(200);

    expect(await listedIds('?search=W-RET1')).not.toContain(id);
    expect(
      await listedIds('?vehicleKind=decommissioned&search=W-RET1'),
    ).toContain(id);
    const detail = await call('get', `/${id}`).expect(200);
    expect(detail.body.decommission_reason).toBe('SCRAPPED');

    await call('post', `/${id}/reactivate`).expect(200);
    expect(await listedIds('?search=W-RET1')).toContain(id);
  });

  it('deletes a vehicle without documents, together with its owner entry', async () => {
    const customer = await prismaA.customer.create({
      data: {
        tenant_id: tenantA,
        type: 'PRIVATE',
        first_name: 'Erika',
        last_name: 'Muster',
      },
    });
    const id = await createVehicle('W-DEL1', customer.id);

    await call('delete', `/${id}`).expect(204);

    await call('get', `/${id}`).expect(404);
    expect(
      await prismaA.vehicleParty.count({ where: { vehicle_id: id } }),
    ).toBe(0);
  });

  it('refuses to delete a vehicle with history and names the reason', async () => {
    const id = await createVehicle('W-HIS1');
    await prismaA.vehicleNotice.create({
      data: { tenant_id: tenantA, vehicle_id: id, type: 'REMARK', title: 'Note' },
    });

    const check = await call('get', `/${id}/deletion-check`).expect(200);
    expect(check.body.blocker).toBe('VEHICLE_DELETE_HAS_HISTORY');
    const response = await call('delete', `/${id}`).expect(409);
    expect(response.body.code).toBe('VEHICLE_DELETE_HAS_HISTORY');
    await call('get', `/${id}`).expect(200);
  });

  it('keeps another tenant out', async () => {
    const id = await createVehicle('W-TEN1');

    await call('delete', `/${id}`, tokenB).expect(404);
    await call('post', `/${id}/decommission`, tokenB)
      .send({ reason: 'SOLD' })
      .expect(404);
    await call('get', `/${id}`).expect(200);
  });
});
