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

/** AUT-1238: a duplicate email answers CUSTOMER_EMAIL_TAKEN naming the customer of the same tenant, never PRISMA_P2002. */
describe('Customer email already taken (e2e)', () => {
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
    const a = await createTestTenant(basePrisma, 'aut1238a');
    const b = await createTestTenant(basePrisma, 'aut1238b');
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
      .post('/api/customers')
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const patch = (token: string, id: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .patch(`/api/customers/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const EMAIL = 'petra.pendler@example.at';

  it('refuses a second create with the same email and names the existing customer', async () => {
    const first = await post(tokenA, {
      first_name: 'Petra',
      last_name: 'Pendler',
      email: EMAIL,
    }).expect(201);

    const second = await post(tokenA, {
      first_name: 'Petra',
      last_name: 'Pendler',
      email: EMAIL,
      address_street: 'Hauptstraße 1',
    }).expect(409);

    expect(second.body.code).toBe('CUSTOMER_EMAIL_TAKEN');
    expect(second.body.existingCustomerId).toBe(first.body.id);
    expect(second.body.existingCustomerName).toBe('Petra Pendler');
    expect(JSON.stringify(second.body)).not.toContain('PRISMA');
  });

  it('refuses changing a customer to an email another customer holds', async () => {
    const holder = await post(tokenA, {
      first_name: 'Holder',
      last_name: 'Mail',
      email: 'holder.mail@example.at',
    }).expect(201);
    const other = await post(tokenA, {
      first_name: 'Other',
      last_name: 'Person',
    }).expect(201);

    const response = await patch(tokenA, other.body.id as string, {
      email: 'holder.mail@example.at',
    }).expect(409);

    expect(response.body.code).toBe('CUSTOMER_EMAIL_TAKEN');
    expect(response.body.existingCustomerId).toBe(holder.body.id);
  });

  it('does not report a customer of another tenant: the same email is free there', async () => {
    const response = await post(tokenB, {
      first_name: 'Petra',
      last_name: 'Pendler',
      email: EMAIL,
    }).expect(201);
    expect(response.body.tenant_id).toBe(tenantB);
  });
});
