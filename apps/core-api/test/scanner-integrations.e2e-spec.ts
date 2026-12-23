import { randomUUID } from 'node:crypto';
import {
  Controller,
  INestApplication,
  MiddlewareConsumer,
  Module,
  NestModule,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { NextFunction, Response } from 'express';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { Public } from '../src/common/decorators/public.decorator.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import {
  ScannerAuthGuard,
  type ScannerRequest,
} from '../src/integrations/autoscan/scanner-auth.guard.js';
import { ScannerModule } from '../src/integrations/autoscan/scanner.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** Stands in for the SOAP endpoint of AS-1b: it only proves whether the guard lets a credential pair in. */
@Public()
@UseGuards(ScannerAuthGuard)
@Controller('scanner-admin-fixture')
class ScannerAdminFixtureController {
  @Post('ping')
  ping() {
    return { ok: true };
  }
}

@Module({
  imports: [ScannerModule],
  controllers: [ScannerAdminFixtureController],
})
class ScannerAdminFixtureModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply((req: ScannerRequest, _res: Response, next: NextFunction) => {
        const header = req.headers['x-test-authentication-token'];
        req.scannerAuthenticationToken =
          typeof header === 'string' ? header : undefined;
        next();
      })
      .forRoutes(ScannerAdminFixtureController);
  }
}

type Secrets = {
  basicUsername: string;
  accessKey: string;
  authenticationToken: string;
};

const SECRET_FIELD = /access_key_hash|token_hash|accessKey|authenticationToken/;

describe('Scanner integration admin (e2e, AUT-1188)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let authService: AuthService;
  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;
  let adminA: string;
  let adminB: string;
  let techA: string;
  let salesA: string;
  let siteA: string;
  let siteA2: string;
  let warehouseA: string;
  let warehouseA2: string;
  let binA: string;
  let toteA: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule, ScannerAdminFixtureModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    prisma = app.get(PrismaService);
    authService = app.get(AuthService);

    tenantA = await createTestTenant(prisma, 'scanner-admin-a');
    tenantB = await createTestTenant(prisma, 'scanner-admin-b');
    adminA = `Bearer ${createTestAuthToken(authService, tenantA, { role: 'ADMIN' })}`;
    adminB = `Bearer ${createTestAuthToken(authService, tenantB, { role: 'ADMIN' })}`;
    techA = await createMemberBearer(prisma, authService, tenantA, 'TECH');
    salesA = await createMemberBearer(prisma, authService, tenantA, 'SALES');

    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    siteA = await resolveTestMainSiteId(prisma, tenantA.tenantId);
    const mainSite = await tenantPrisma.site.findFirstOrThrow({
      where: { id: siteA },
      select: { legal_entity_id: true },
    });
    const second = await tenantPrisma.site.create({
      data: {
        tenant_id: tenantA.tenantId,
        legal_entity_id: mainSite.legal_entity_id,
        code: 'SECOND',
        name: 'Second site',
        timezone: 'Europe/Vienna',
        slot_minutes: 30,
        holiday_country_iso: 'AT',
        is_active: true,
      },
    });
    siteA2 = second.id;
    const location = (
      site: string,
      code: string,
      type: 'warehouse' | 'bin' | 'staging_tote',
    ) =>
      tenantPrisma.storageLocation.create({
        data: {
          tenant_id: tenantA.tenantId,
          site_id: site,
          code,
          name: code,
          type,
        },
        select: { id: true },
      });
    warehouseA = (await location(siteA, 'WH-A', 'warehouse')).id;
    warehouseA2 = (await location(siteA2, 'WH-A2', 'warehouse')).id;
    binA = (await location(siteA, 'BIN-A', 'bin')).id;
    toteA = (await location(siteA, 'TOTE-A', 'staging_tote')).id;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenantA.tenantId);
    await cleanupTestTenantGraph(prisma, tenantB.tenantId);
    await teardownTestApp(app, prisma);
  });

  async function createIntegration(
    bearer = adminA,
    name = 'Pilot scanner',
  ): Promise<{ id: string; secrets: Secrets }> {
    const res = await request(app.getHttpServer())
      .post('/scanner-integrations')
      .set('Authorization', bearer)
      .send({ name })
      .expect(201);
    return { id: res.body.id, secrets: res.body.secrets };
  }

  function ping(secrets: Secrets, token = secrets.authenticationToken) {
    return request(app.getHttpServer())
      .post('/scanner-admin-fixture/ping')
      .auth(secrets.basicUsername, secrets.accessKey)
      .set('x-test-authentication-token', token);
  }

  it('returns both secrets once, with every module off', async () => {
    const created = await request(app.getHttpServer())
      .post('/scanner-integrations')
      .set('Authorization', adminA)
      .send({ name: 'Once' })
      .expect(201);

    expect(created.body.secrets.accessKey).toMatch(/^[0-9a-f]{64}$/);
    expect(created.body.secrets.authenticationToken).toMatch(/^[0-9a-f-]{36}$/);
    expect(created.body.enabledModules).toEqual([]);
    expect(created.body.anonymousReads).toBe(false);
    await ping(created.body.secrets).expect(201);

    const list = await request(app.getHttpServer())
      .get('/scanner-integrations')
      .set('Authorization', adminA)
      .expect(200);
    const body = JSON.stringify(list.body);
    expect(body).not.toContain(created.body.secrets.accessKey);
    expect(body).not.toContain(created.body.secrets.authenticationToken);
    expect(body).not.toMatch(SECRET_FIELD);
    expect(
      list.body.data.find((row: { id: string }) => row.id === created.body.id),
    ).toBeDefined();
  });

  it('keeps secrets out of the audit entry', async () => {
    const { id, secrets } = await createIntegration();
    const entries = await createTenantAwarePrisma(
      prisma,
      tenantA.tenantId,
    ).auditLog.findMany({
      where: { entity_type: 'ScannerIntegration', entity_id: id },
    });
    expect(entries).toHaveLength(1);
    const payload = JSON.stringify(entries[0]);
    expect(payload).not.toContain(secrets.accessKey);
    expect(payload).not.toContain(secrets.authenticationToken);
  });

  it('rotates: the old pair gets 401, the new pair works', async () => {
    const { id, secrets: oldSecrets } = await createIntegration();
    const rotated = await request(app.getHttpServer())
      .post(`/scanner-integrations/${id}/rotate`)
      .set('Authorization', adminA)
      .expect(201);

    await ping(oldSecrets).expect(401);
    await ping(rotated.body.secrets).expect(201);
    expect(rotated.body.secrets.accessKey).not.toBe(oldSecrets.accessKey);
    expect(rotated.body.rotatedAt).not.toBeNull();
  });

  it('revokes: the pair gets 401 and further rotation is refused', async () => {
    const { id, secrets } = await createIntegration();
    const res = await request(app.getHttpServer())
      .post(`/scanner-integrations/${id}/revoke`)
      .set('Authorization', adminA)
      .expect(200);
    expect(res.body.status).toBe('REVOKED');
    await ping(secrets).expect(401);
    const refused = await request(app.getHttpServer())
      .post(`/scanner-integrations/${id}/rotate`)
      .set('Authorization', adminA)
      .expect(422);
    expect(refused.body.code).toBe('SCANNER_INTEGRATION_REVOKED');
  });

  it('toggles modules and refuses unknown ones', async () => {
    const { id } = await createIntegration();
    const res = await request(app.getHttpServer())
      .patch(`/scanner-integrations/${id}`)
      .set('Authorization', adminA)
      .send({ enabledModules: ['INVENTORY'] })
      .expect(200);
    expect(res.body.enabledModules).toEqual(['INVENTORY']);
    await request(app.getHttpServer())
      .patch(`/scanner-integrations/${id}`)
      .set('Authorization', adminA)
      .send({ enabledModules: ['NOPE'] })
      .expect(400);
  });

  describe('installations and mappings', () => {
    async function installation(id: string): Promise<string> {
      const res = await request(app.getHttpServer())
        .post(`/scanner-integrations/${id}/installations`)
        .set('Authorization', adminA)
        .send({ installationId: randomUUID(), name: 'Branch' })
        .expect(201);
      return res.body.installations[0].id;
    }

    it('maps a storage code to a site, warehouse root and receiving bin', async () => {
      const { id } = await createIntegration();
      const installationRow = await installation(id);
      const res = await request(app.getHttpServer())
        .post(
          `/scanner-integrations/${id}/installations/${installationRow}/mappings`,
        )
        .set('Authorization', adminA)
        .send({
          storageCode: 'HALL-1',
          siteId: siteA,
          warehouseLocationId: warehouseA,
          receivingBinId: binA,
        })
        .expect(201);
      expect(res.body.installations[0].mappings).toEqual([
        expect.objectContaining({
          storageCode: 'HALL-1',
          siteId: siteA,
          warehouseLocationId: warehouseA,
          receivingBinId: binA,
        }),
      ]);
      await request(app.getHttpServer())
        .post(
          `/scanner-integrations/${id}/installations/${installationRow}/mappings`,
        )
        .set('Authorization', adminA)
        .send({ storageCode: 'HALL-1', siteId: siteA })
        .expect(409);
    });

    it('answers 422 when the warehouse root belongs to another site', async () => {
      const { id } = await createIntegration();
      const installationRow = await installation(id);
      const res = await request(app.getHttpServer())
        .post(
          `/scanner-integrations/${id}/installations/${installationRow}/mappings`,
        )
        .set('Authorization', adminA)
        .send({
          storageCode: 'HALL-2',
          siteId: siteA,
          warehouseLocationId: warehouseA2,
        })
        .expect(422);
      expect(res.body.code).toBe('SCANNER_MAPPING_LOCATION_INVALID');
    });

    it('refuses a staging tote as receiving bin: it is excluded from availability', async () => {
      const { id } = await createIntegration();
      const installationRow = await installation(id);
      const res = await request(app.getHttpServer())
        .post(
          `/scanner-integrations/${id}/installations/${installationRow}/mappings`,
        )
        .set('Authorization', adminA)
        .send({
          storageCode: 'HALL-TOTE',
          siteId: siteA,
          receivingBinId: toteA,
        })
        .expect(422);
      expect(res.body.code).toBe('SCANNER_MAPPING_LOCATION_INVALID');
      // Nothing was stored: the same storage code can still be mapped, with a real bin.
      await request(app.getHttpServer())
        .post(
          `/scanner-integrations/${id}/installations/${installationRow}/mappings`,
        )
        .set('Authorization', adminA)
        .send({ storageCode: 'HALL-TOTE', siteId: siteA, receivingBinId: binA })
        .expect(201);
    });

    it('answers 422 when the receiving bin is not a bin', async () => {
      const { id } = await createIntegration();
      const installationRow = await installation(id);
      await request(app.getHttpServer())
        .post(
          `/scanner-integrations/${id}/installations/${installationRow}/mappings`,
        )
        .set('Authorization', adminA)
        .send({
          storageCode: 'HALL-3',
          siteId: siteA,
          receivingBinId: warehouseA,
        })
        .expect(422);
    });
  });

  describe('user links', () => {
    it('links an autoscan user to a staff member and removes the link', async () => {
      const { id } = await createIntegration();
      const options = await request(app.getHttpServer())
        .get('/scanner-integrations/options')
        .set('Authorization', adminA)
        .expect(200);
      const staff = options.body.users.find(
        (user: { email: string }) => user.email === techEmail(),
      );
      expect(staff).toBeDefined();

      const linked = await request(app.getHttpServer())
        .post(`/scanner-integrations/${id}/user-links`)
        .set('Authorization', adminA)
        .send({ scannerUserId: 'scanner-user-1', userId: staff.id })
        .expect(201);
      expect(linked.body.userLinks[0].userEmail).toBe(techEmail());

      await request(app.getHttpServer())
        .post(`/scanner-integrations/${id}/user-links`)
        .set('Authorization', adminA)
        .send({ scannerUserId: 'scanner-user-1', userId: staff.id })
        .expect(409);

      const removed = await request(app.getHttpServer())
        .delete(
          `/scanner-integrations/${id}/user-links/${linked.body.userLinks[0].id}`,
        )
        .set('Authorization', adminA)
        .expect(200);
      expect(removed.body.userLinks).toEqual([]);
    });

    it('refuses a user who is not a member of the tenant', async () => {
      const { id } = await createIntegration();
      const other = await prisma.user.create({
        data: {
          firebaseUid: `e2e-other-${randomUUID()}`,
          email: `other-${randomUUID()}@example.com`,
          active_tenant_id: tenantB.tenantId,
          memberships: {
            create: {
              tenant_id: tenantB.tenantId,
              role: 'TECH',
              is_active: true,
            },
          },
        },
        select: { id: true },
      });
      const res = await request(app.getHttpServer())
        .post(`/scanner-integrations/${id}/user-links`)
        .set('Authorization', adminA)
        .send({ scannerUserId: 'x', userId: other.id })
        .expect(422);
      expect(res.body.code).toBe('SCANNER_USER_INVALID');
    });

    function techEmail(): string {
      return `tech-${tenantA.tenantId}@example.com`;
    }
  });

  describe('request log', () => {
    it('lists the log of the integration, paginated, without bodies or secrets', async () => {
      const { id } = await createIntegration();
      const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
      await tenantPrisma.scannerRequestLog.createMany({
        data: ['GetArticles', 'GetStorageInfo'].map((operation) => ({
          tenant_id: tenantA.tenantId,
          integration_id: id,
          operation,
          outcome: 'EXECUTED',
          status_code: 200,
          latency_ms: 12,
        })),
      });

      const res = await request(app.getHttpServer())
        .get(`/scanner-integrations/${id}/requests?page=2&pageSize=1`)
        .set('Authorization', adminA)
        .expect(200);
      expect(res.body).toEqual(
        expect.objectContaining({ total: 2, page: 2, pageSize: 1 }),
      );
      expect(res.body.data).toHaveLength(1);
      expect(JSON.stringify(res.body)).not.toMatch(SECRET_FIELD);
    });
  });

  describe('access', () => {
    type Route = [
      method: 'get' | 'post' | 'patch' | 'delete',
      path: string,
      body?: object,
    ];
    const routes = (id: string): Route[] => {
      const base = `/scanner-integrations/${id}`;
      const uuid = randomUUID();
      return [
        ['get', '/scanner-integrations'],
        ['get', '/scanner-integrations/options'],
        ['post', '/scanner-integrations', { name: 'x' }],
        ['patch', base, { name: 'y' }],
        ['post', `${base}/rotate`],
        ['post', `${base}/revoke`],
        ['get', `${base}/requests`],
        ['get', '/scanner-integrations/duplicate-writes'],
        ['post', `${base}/installations`, { installationId: randomUUID() }],
        ['delete', `${base}/installations/${uuid}`],
        ['patch', `${base}/installations/${uuid}`, { blocked: true }],
        [
          'post',
          `${base}/installations/${uuid}/mappings`,
          { storageCode: 'A', siteId: uuid },
        ],
        ['delete', `${base}/mappings/${uuid}`],
        ['post', `${base}/user-links`, { scannerUserId: 'u', userId: uuid }],
        ['delete', `${base}/user-links/${uuid}`],
        ['patch', `${base}/user-links/${uuid}`, { blocked: true }],
      ];
    };

    it('covers every route of the controller', () => {
      expect(routes(randomUUID())).toHaveLength(16);
    });

    it.each([
      ['TECH', () => techA],
      ['SALES', () => salesA],
    ])('answers %s with 403 on every route', async (_role, bearer) => {
      const { id } = await createIntegration();
      for (const [method, path, body] of routes(id)) {
        const call = request(app.getHttpServer())
          [method](path)
          .set('Authorization', bearer());
        await (body ? call.send(body) : call).expect(403);
      }
    });

    it('does not show or change an integration of another tenant', async () => {
      const { id } = await createIntegration();
      const list = await request(app.getHttpServer())
        .get('/scanner-integrations')
        .set('Authorization', adminB)
        .expect(200);
      expect(list.body.data.map((row: { id: string }) => row.id)).not.toContain(
        id,
      );
      await request(app.getHttpServer())
        .post(`/scanner-integrations/${id}/rotate`)
        .set('Authorization', adminB)
        .expect(404);
    });
  });
});
