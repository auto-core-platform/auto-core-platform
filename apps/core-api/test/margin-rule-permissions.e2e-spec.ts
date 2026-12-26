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
  runWithTenantContext,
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
  let ruleId: string;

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
    const created = await request(app.getHttpServer())
      .post('/api/margin-rules')
      .set('Authorization', bearers.ADMIN)
      .send({ name: 'Seed Rule', markup_percent: 20, priority: 5 })
      .expect(201);
    ruleId = created.body.id;
  });

  afterAll(async () => {
    await runWithTenantContext(tenant.tenantId, async () => {
      await prisma.marginRule.deleteMany({
        where: { tenant_id: tenant.tenantId },
      });
    });
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app);
  });

  const writes: ReadonlyArray<{
    label: string;
    send: (auth: string) => request.Test;
  }> = [
    {
      label: 'POST /',
      send: (auth) =>
        request(app.getHttpServer())
          .post('/api/margin-rules')
          .set('Authorization', auth)
          .send({ name: 'Denied', markup_percent: 10 }),
    },
    {
      label: 'PUT /threshold',
      send: (auth) =>
        request(app.getHttpServer())
          .put('/api/margin-rules/threshold')
          .set('Authorization', auth)
          .send({ price_jump_threshold_percent: 15 }),
    },
    {
      label: 'PUT /:id',
      send: (auth) =>
        request(app.getHttpServer())
          .put(`/api/margin-rules/${ruleId}`)
          .set('Authorization', auth)
          .send({ name: 'Denied', markup_percent: 11 }),
    },
    {
      label: 'PATCH /:id',
      send: (auth) =>
        request(app.getHttpServer())
          .patch(`/api/margin-rules/${ruleId}`)
          .set('Authorization', auth)
          .send({ markup_percent: 12 }),
    },
    {
      label: 'DELETE /:id',
      send: (auth) =>
        request(app.getHttpServer())
          .delete(`/api/margin-rules/${ruleId}`)
          .set('Authorization', auth),
    },
  ];

  describe.each(['ACCOUNTING', 'TECH'] as const)('role %s', (role) => {
    it('refuses list and threshold reads with 403 from the permission guard', async () => {
      for (const path of ['', '/threshold']) {
        const res = await get(path, role).expect(403);
        expect(res.body.code).toBe('FORBIDDEN_PERMISSION');
      }
    });

    it('refuses the sample price calculation with 403', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/margin-rules/preview')
        .set('Authorization', bearers[role])
        .send({ cost: 12.35 })
        .expect(403);
      expect(res.body.code).toBe('FORBIDDEN_PERMISSION');
    });
  });

  describe.each(['ACCOUNTING', 'TECH', 'SALES'] as const)('role %s', (role) => {
    it.each(writes)('refuses $label with 403', async ({ send }) => {
      const res = await send(bearers[role]).expect(403);
      expect(res.body.code).toBe('FORBIDDEN_PERMISSION');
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

  describe.each(['OWNER', 'ADMIN'] as const)('role %s', (role) => {
    it('updates a rule with PUT and PATCH in tenant scope', async () => {
      const put = await request(app.getHttpServer())
        .put(`/api/margin-rules/${ruleId}`)
        .set('Authorization', bearers[role])
        .send({ name: `Put by ${role}`, markup_percent: 21 })
        .expect(200);
      expect(put.body).toMatchObject({ id: ruleId, name: `Put by ${role}` });
      const patch = await request(app.getHttpServer())
        .patch(`/api/margin-rules/${ruleId}`)
        .set('Authorization', bearers[role])
        .send({ markup_percent: 22 })
        .expect(200);
      expect(patch.body.id).toBe(ruleId);
    });
  });

  it('lets ADMIN create and delete a rule', async () => {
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
