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
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './helpers/firebase-auth-e2e-mocks.js';

const STOCK = '/api/vehicle-stock';
const YEAR = new Date().getUTCFullYear();
const MARGIN = `${STOCK}/reports/margin?from=${YEAR}-01-01&to=${YEAR}-12-31`;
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
    stubFirebaseAdminAuthForCustomClaimsE2e();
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

  const denied: Array<{
    name: string;
    method: 'get' | 'post' | 'patch';
    url: string;
    body?: Record<string, unknown>;
  }> = [
    { name: 'list', method: 'get', url: `${STOCK}?page=1` },
    { name: 'capped count', method: 'get', url: `${STOCK}/capped-count` },
    {
      name: 'stock age report',
      method: 'get',
      url: `${STOCK}/reports/stock-age`,
    },
    { name: 'margin report', method: 'get', url: MARGIN },
    {
      name: 'gewaehrleistung due',
      method: 'get',
      url: `${STOCK}/gewaehrleistung-due`,
    },
    { name: 'detail', method: 'get', url: `${STOCK}/${VEHICLE_ID}` },
    { name: 'patch', method: 'patch', url: `${STOCK}/${VEHICLE_ID}`, body: {} },
    {
      name: 'move site',
      method: 'post',
      url: `${STOCK}/${VEHICLE_ID}/move-site`,
      body: {},
    },
  ];

  describe.each(['ACCOUNTING', 'TECH'] as const)('role %s', (role) => {
    it.each(denied)('refuses $name with 403', async ({ method, url, body }) => {
      const res = await call(method, url, bearers[role], body).expect(403);
      expect(res.body).toMatchObject({ statusCode: 403 });
    });
  });

  it('keeps access for OWNER per operation table', async () => {
    await call('get', `${STOCK}?page=1`, bearers.OWNER).expect(200);
    await call(
      'get',
      `${STOCK}/gewaehrleistung-due?endsWithinDays=30`,
      bearers.OWNER,
    ).expect(200);
    await call('get', MARGIN, bearers.OWNER).expect(200);
  });
});
