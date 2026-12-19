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

/** AUT-2711: the address is a prerequisite for an order, never for creating or changing a customer. */
describe('Customer without address (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let authToken: string;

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
    const tenant = await createTestTenant(basePrisma, 'aut2711');
    tenantId = tenant.tenantId;
    authToken = createTestAuthToken(app.get<AuthService>(AuthService), tenant);
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenantId);
    await teardownTestApp(app);
  });

  const post = (body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post('/api/customers')
      .set('Authorization', `Bearer ${authToken}`)
      .send(body);

  const patch = (id: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .patch(`/api/customers/${id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send(body);

  it('creates a customer without any address field', async () => {
    const response = await post({
      type: 'PRIVATE',
      first_name: 'No',
      last_name: 'Address',
    }).expect(201);
    expect(response.body.address_city ?? null).toBeNull();
  });

  it('keeps the customer when Ort is cleared with PATCH', async () => {
    const created = await post({
      first_name: 'Clear',
      last_name: 'City',
      address_street: 'Hauptstraße 1',
      address_zip: '1010',
      address_city: 'Wien',
    }).expect(201);

    const updated = await patch(created.body.id as string, {
      address_city: '',
    }).expect(200);
    expect(updated.body.address_zip).toBe('1010');
    expect(updated.body.address_city || null).toBeNull();
  });

  it('keeps the customer when Straße, PLZ and Ort are all cleared with PATCH', async () => {
    const created = await post({
      first_name: 'Clear',
      last_name: 'All',
      address_street: 'Hauptstraße 1',
      address_zip: '1010',
      address_city: 'Wien',
    }).expect(201);

    const updated = await patch(created.body.id as string, {
      address_street: '',
      address_zip: '',
      address_city: '',
    }).expect(200);
    for (const key of ['address_street', 'address_zip', 'address_city']) {
      expect(updated.body[key] || null).toBeNull();
    }
    expect(updated.body.first_name).toBe('Clear');
  });
});
