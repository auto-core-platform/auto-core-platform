import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

type Method = 'get' | 'post' | 'patch' | 'delete';
const MISSING = '00000000-0000-4000-8000-000000000000';

/** AUT-2420: ACCOUNTING may only write where the operation table allows it, also on unguarded controllers. */
describe('ACCOUNTING write restriction (AUT-2420 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  const bearers = {} as Record<
    'OWNER' | 'ADMIN' | 'SALES' | 'ACCOUNTING',
    string
  >;

  const call = (method: Method, url: string, auth: string, body?: object) => {
    const req = request(app.getHttpServer())
      [method](url)
      .set('Authorization', auth);
    return body ? req.send(body) : req;
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    basePrisma = app.get(PrismaService);
    const authService = app.get(AuthService);
    tenant = await createTestTenant(basePrisma, 'aut2420');
    bearers.OWNER = `Bearer ${createTestAuthToken(authService, tenant)}`;
    for (const role of ['ADMIN', 'SALES', 'ACCOUNTING'] as const) {
      bearers[role] = await createMemberBearer(
        basePrisma,
        authService,
        tenant,
        role,
      );
    }
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(
      createTenantAwarePrisma(basePrisma, tenant.tenantId),
      tenant.tenantId,
    );
    await teardownTestApp(app);
  });

  /** One money write per area: vehicle sale, credit note, invoice, purchase invoice, settlement. */
  const moneyWrites: Array<[string, Method, string, object]> = [
    [
      'vehicle sale finalize',
      'post',
      `/api/vehicle-sales/${MISSING}/finalize`,
      {},
    ],
    [
      'vehicle sale create',
      'post',
      '/api/vehicle-sales',
      { vehicleId: MISSING },
    ],
    [
      'credit note finalize',
      'post',
      `/api/credit-notes/${MISSING}/finalize`,
      {},
    ],
    ['credit note create', 'post', `/api/invoices/${MISSING}/credit-notes`, {}],
    ['invoice draft', 'post', '/api/invoices/drafts', {}],
    ['purchase invoice create', 'post', '/api/purchase-invoices', {}],
    [
      'purchase invoice pay',
      'patch',
      `/api/purchase-invoices/${MISSING}/pay`,
      {},
    ],
    ['settlement record', 'post', `/api/invoices/${MISSING}/settlement`, {}],
  ];

  describe('ACCOUNTING', () => {
    it.each(moneyWrites)(
      'refuses %s with 403',
      async (_n, method, url, body) => {
        await call(method, url, bearers.ACCOUNTING, body).expect(403);
      },
    );

    it('keeps an allowed write (saved view)', async () => {
      await call('post', '/api/saved-views', bearers.ACCOUNTING, {
        listPath: '/sales/invoices',
        name: 'Accounting view',
        href: '/sales/invoices?filter_status=ISSUED',
      }).expect(201);
    });

    it('keeps allowed reads', async () => {
      await call(
        'get',
        '/api/saved-views?listPath=%2Fsales%2Finvoices',
        bearers.ACCOUNTING,
      ).expect(200);
    });
  });

  describe.each(['OWNER', 'ADMIN', 'SALES'] as const)('role %s', (role) => {
    it('is not blocked by the accounting restriction on the finalize route', async () => {
      const res = await call(
        'post',
        `/api/vehicle-sales/${MISSING}/finalize`,
        bearers[role],
      );
      expect(res.status).not.toBe(403);
    });
  });
});
