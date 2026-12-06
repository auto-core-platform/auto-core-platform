import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { TenantMemberRole } from '@prisma/client';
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

const STOCK = '/api/vehicle-stock';
const VEHICLE_ID = '00000000-0000-4000-8000-000000000001';

/** AUT-1776: VehicleStockController enforces the operation table (PermissionGuard). */
describe('Vehicle stock permissions (AUT-1776 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  const bearers = {} as Record<'OWNER' | 'ACCOUNTING' | 'TECH', string>;

  const call = (
    method: 'get' | 'post' | 'patch',
    url: string,
    auth: string,
    payload?: Record<string, unknown>,
  ) => {
    const req = request(app.getHttpServer())
      [method](url)
      .set('Authorization', auth);
    return payload ? req.send(payload) : req;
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
    tenant = await createTestTenant(basePrisma, 'aut1776');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    bearers.OWNER = `Bearer ${createTestAuthToken(authService, tenant)}`;
    for (const role of ['ACCOUNTING', 'TECH'] as TenantMemberRole[]) {
      bearers[role as 'ACCOUNTING' | 'TECH'] = await createMemberBearer(
        basePrisma,
        authService,
        tenant,
        role,
      );
    }
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app);
  });

  const denied: Array<
    [string, 'get' | 'post' | 'patch', string, Record<string, unknown>?]
  > = [
    ['list', 'get', `${STOCK}?page=1`],
    ['capped count', 'get', `${STOCK}/capped-count`],
    ['stock age report', 'get', `${STOCK}/reports/stock-age`],
    [
      'margin report',
      'get',
      `${STOCK}/reports/margin?from=2026-01-01&to=2026-12-31`,
    ],
    ['gewaehrleistung due', 'get', `${STOCK}/gewaehrleistung-due`],
    ['detail', 'get', `${STOCK}/${VEHICLE_ID}`],
    ['patch', 'patch', `${STOCK}/${VEHICLE_ID}`, {}],
    ['move site', 'post', `${STOCK}/${VEHICLE_ID}/move-site`, {}],
  ];

  describe.each(['ACCOUNTING', 'TECH'] as const)('role %s', (role) => {
    it.each(denied)('refuses %s with 403', async (_n, method, url, body) => {
      const res = await call(method, url, bearers[role], body).expect(403);
      expect(res.body).toMatchObject({ statusCode: 403 });
    });
  });

  it('keeps access for OWNER per operation table', async () => {
    await call('get', `${STOCK}?page=1`, bearers.OWNER).expect(200);
    await call('get', `${STOCK}/gewaehrleistung-due`, bearers.OWNER).expect(
      200,
    );
    await call(
      'get',
      `${STOCK}/reports/margin?from=2026-01-01&to=2026-12-31`,
      bearers.OWNER,
    ).expect(200);
  });
});
