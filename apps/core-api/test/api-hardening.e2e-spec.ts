import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { GlobalExceptionFilter } from '../src/common/filters/global-exception.filter.js';
import { configureJsonContentTypeGuard } from '../src/common/http/json-content-type.middleware.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

/** AUT-2621: 415 for non-JSON bodies, 404 with code for a malformed path id, `Idempotency-Key` on POST /customers. */
describe('API hardening (e2e)', () => {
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
    configureJsonContentTypeGuard(app);
    app.useGlobalPipes(createGlobalValidationPipe());
    app.useGlobalFilters(new GlobalExceptionFilter());
    await app.init();

    const basePrisma = app.get<PrismaService>(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'aut2621');
    tenantId = tenant.tenantId;
    authToken = createTestAuthToken(app.get<AuthService>(AuthService), tenant);
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenantId);
    await teardownTestApp(app);
  });

  const auth = (req: request.Test) =>
    req.set('Authorization', `Bearer ${authToken}`);
  const countCustomers = (firstName: string) =>
    prisma.customer.count({
      where: { tenant_id: tenantId, first_name: firstName },
    });

  describe('content type', () => {
    it('POST with text/plain answers 415 UNSUPPORTED_MEDIA_TYPE', async () => {
      const res = await auth(
        request(app.getHttpServer()).post('/api/customers'),
      )
        .set('Content-Type', 'text/plain')
        .send('{"first_name":"Plain","last_name":"Text"}')
        .expect(415);
      expect(res.body.code).toBe('UNSUPPORTED_MEDIA_TYPE');
      expect(await countCustomers('Plain')).toBe(0);
    });

    it('POST with form-urlencoded answers 415 and creates no customer', async () => {
      const res = await auth(
        request(app.getHttpServer()).post('/api/customers'),
      )
        .type('form')
        .send({ first_name: 'FormBody', last_name: 'Test' })
        .expect(415);
      expect(res.body.code).toBe('UNSUPPORTED_MEDIA_TYPE');
      expect(await countCustomers('FormBody')).toBe(0);
    });

    it('a valid JSON POST stays unchanged', async () => {
      await auth(request(app.getHttpServer()).post('/api/customers'))
        .send({ first_name: 'JsonBody', last_name: 'Test' })
        .expect(201);
      expect(await countCustomers('JsonBody')).toBe(1);
    });
  });

  describe('malformed UUID in the path', () => {
    it.each([
      '/api/inventory/kein-uuid',
      '/api/vendors/kein-uuid',
      '/api/customers/kein-uuid',
      '/api/hr/attendance/kein-uuid/clock',
      '/api/stock-transfers/kein-uuid',
    ])(
      'GET %s answers 404 RESOURCE_NOT_FOUND without echoing the id',
      async (path) => {
        const res = await auth(request(app.getHttpServer()).get(path)).expect(
          404,
        );
        expect(res.body.code).toBe('RESOURCE_NOT_FOUND');
        expect(JSON.stringify(res.body)).not.toContain('kein-uuid');
      },
    );

    it('leave cancel and attendance cancel answer the same', async () => {
      const leave = await auth(
        request(app.getHttpServer()).post('/api/hr/leave/kein-uuid/cancel'),
      )
        .send({})
        .expect(404);
      const attendance = await auth(
        request(app.getHttpServer()).post(
          '/api/hr/attendance/kein-uuid/cancel',
        ),
      )
        .send({})
        .expect(404);
      expect(leave.body.code).toBe('RESOURCE_NOT_FOUND');
      expect(attendance.body.code).toBe(leave.body.code);
      expect(JSON.stringify(leave.body)).not.toContain('kein-uuid');
      expect(JSON.stringify(attendance.body)).not.toContain('kein-uuid');
    });
  });

  describe('Idempotency-Key on POST /customers', () => {
    const body = { first_name: 'Idem', last_name: 'Customer' };
    const post = (key?: string, payload: object = body) => {
      const req = auth(request(app.getHttpServer()).post('/api/customers'));
      return (key ? req.set('Idempotency-Key', key) : req).send(payload);
    };

    it('the same key twice returns the same response and one customer', async () => {
      const first = await post('aut2621-key-1').expect(201);
      const second = await post('aut2621-key-1').expect(201);
      expect(second.body.id).toBe(first.body.id);
      expect(await countCustomers('Idem')).toBe(1);
    });

    it('five parallel requests with one key create one customer', async () => {
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          post('aut2621-parallel', { first_name: 'Para', last_name: 'Llel' }),
        ),
      );
      const created = results.filter((r) => r.status === 201);
      expect(created.length).toBeGreaterThanOrEqual(1);
      expect(results.every((r) => r.status === 201 || r.status === 409)).toBe(
        true,
      );
      expect(await countCustomers('Para')).toBe(1);
    });

    it('the same key with another body answers 422 IDEMPOTENCY_KEY_REUSED', async () => {
      await post('aut2621-key-2').expect(201);
      const res = await post('aut2621-key-2', {
        first_name: 'Other',
        last_name: 'Body',
      }).expect(422);
      expect(res.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
      expect(await countCustomers('Other')).toBe(0);
    });

    it('without a key, two customers with the same name stay allowed', async () => {
      const payload = { first_name: 'NoKey', last_name: 'Twin' };
      await post(undefined, payload).expect(201);
      await post(undefined, payload).expect(201);
      expect(await countCustomers('NoKey')).toBe(2);
    });
  });
});
