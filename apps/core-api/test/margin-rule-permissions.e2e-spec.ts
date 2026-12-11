import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { AuthService } from '../src/auth/auth.service.js';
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

type Role = 'OWNER' | 'ADMIN' | 'SALES' | 'ACCOUNTING' | 'TECH';

/** AUT-2175: margin rules and price jump threshold are gated by margin_rule.* operations. */
describe('Margin rule permissions (AUT-2175 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  const bearers = {} as Record<Role, string>;

  const get = (path: string, role: Role) =>
    request(app.getHttpServer())
      .get(`/api/margin-rules${path}`)
      .set('Authorization', bearers[role]);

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
    tenant = await createTestTenant(basePrisma, 'aut2175');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    bearers.OWNER = `Bearer ${createTestAuthToken(authService, tenant)}`;
    for (const role of [
      'ADMIN',
      'SALES',
      'ACCOUNTING',
      'TECH',
    ] as TenantMemberRole[]) {
      bearers[role as Role] = await createMemberBearer(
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

  describe.each(['ACCOUNTING', 'TECH'] as const)('role %s', (role) => {
    it('refuses list and threshold reads with 403', async () => {
      await get('', role).expect(403);
      await get('/threshold', role).expect(403);
    });

    it('refuses writes with 403', async () => {
      await request(app.getHttpServer())
        .post('/api/margin-rules')
        .set('Authorization', bearers[role])
        .send({ name: 'Denied', markup_percent: 10 })
        .expect(403);
      await request(app.getHttpServer())
        .put('/api/margin-rules/threshold')
        .set('Authorization', bearers[role])
        .send({ price_jump_threshold_percent: 15 })
        .expect(403);
    });
  });

  describe.each(['OWNER', 'ADMIN', 'SALES'] as const)('role %s', (role) => {
    it('reads rules and threshold with 200', async () => {
      const list = await get('', role).expect(200);
      expect(Array.isArray(list.body)).toBe(true);
      const threshold = await get('/threshold', role).expect(200);
      expect(threshold.body).toHaveProperty('price_jump_threshold_percent');
    });
  });

  it('refuses SALES writes with 403 and lets ADMIN create and delete in tenant scope', async () => {
    await request(app.getHttpServer())
      .post('/api/margin-rules')
      .set('Authorization', bearers.SALES)
      .send({ name: 'Sales Rule', markup_percent: 10 })
      .expect(403);
    const created = await request(app.getHttpServer())
      .post('/api/margin-rules')
      .set('Authorization', bearers.ADMIN)
      .send({ name: 'Admin Rule', markup_percent: 30, priority: 10 })
      .expect(201);
    expect(created.body.name).toBe('Admin Rule');
    await request(app.getHttpServer())
      .delete(`/api/margin-rules/${created.body.id}`)
      .set('Authorization', bearers.ADMIN)
      .expect(200);
  });
});
