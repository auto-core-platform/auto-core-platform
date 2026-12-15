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

/** AUT-2477: DTO validation answers with a code and `field_issues`, never with raw validator text. */
describe('API validation field issues (e2e)', () => {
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
    const tenant = await createTestTenant(basePrisma, 'aut2477');
    tenantId = tenant.tenantId;
    authToken = createTestAuthToken(app.get<AuthService>(AuthService), tenant);
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenantId);
    await teardownTestApp(app);
  });

  const send = (path: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${authToken}`)
      .send(body);

  it('WHEN a customer has no name THEN CUSTOMER_NAME_REQUIRED, not a "too long" issue', async () => {
    const response = await send('/api/customers', {}).expect(400);
    expect(response.body.code).toBe('CUSTOMER_NAME_REQUIRED');
    expect(JSON.stringify(response.body)).not.toMatch(/shorter than/);
  });

  it('WHEN e-mail is invalid and a property is unknown THEN every field is listed', async () => {
    const response = await send('/api/customers', {
      first_name: 'A',
      last_name: 'B',
      email: 'kein-email',
      foo: 1,
      phone: 'abc',
    }).expect(400);
    expect(response.body.code).toBe('VALIDATION_FAILED');
    expect(response.body.field_issues).toEqual(
      expect.arrayContaining([
        { field: 'email', code: 'invalid_email' },
        { field: 'foo', code: 'unknown_property' },
        { field: 'phone', code: 'invalid_format' },
      ]),
    );
    expect(response.body.message).toBe('Validation failed');
  });

  it('WHEN a vehicle sale has no price THEN sale_price is required, not too large', async () => {
    const response = await send('/api/vehicle-sales', {}).expect(400);
    expect(response.body.code).toBe('VALIDATION_FAILED');
    expect(response.body.field_issues).toEqual(
      expect.arrayContaining([{ field: 'sale_price', code: 'required' }]),
    );
  });

  it('WHEN a vehicle sale price is not a number THEN invalid_number', async () => {
    const response = await send('/api/vehicle-sales', {
      sale_price: 'abc',
    }).expect(400);
    expect(response.body.field_issues).toEqual(
      expect.arrayContaining([{ field: 'sale_price', code: 'invalid_number' }]),
    );
  });
});
