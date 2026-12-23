import { randomUUID } from 'node:crypto';
import {
  Controller,
  INestApplication,
  MiddlewareConsumer,
  Module,
  NestModule,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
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
import {
  createScannerCredentials,
  hashScannerCredentials,
  type ScannerCredentials,
} from '../src/integrations/autoscan/scanner-credentials.js';
import { ScannerError } from '../src/integrations/autoscan/scanner-errors.js';
import { ScannerRequestLogInterceptor } from '../src/integrations/autoscan/scanner-request-log.interceptor.js';
import { ScannerRequestResolver } from '../src/integrations/autoscan/scanner-request-resolver.service.js';
import { ScannerModule } from '../src/integrations/autoscan/scanner.module.js';
import type { ScannerOperation } from '../src/permissions/operation-table.scanner.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { resolveApiKeyPepper } from '../src/public-api/api-keys/api-key-pepper.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/**
 * Stands in for the SOAP endpoint of AS-1b: it takes InstallationId, UserId and the operation from a JSON body
 * and answers type-3 errors with their A309xx status code, as the adapter will.
 */
@Public()
@UseGuards(ScannerAuthGuard)
@UseInterceptors(ScannerRequestLogInterceptor)
@Controller('scanner-fixture')
class ScannerFixtureController {
  constructor(private readonly resolver: ScannerRequestResolver) {}

  @Post('op')
  async op(@Req() req: ScannerRequest) {
    const principal = req.scannerPrincipal!;
    const body = req.body as {
      operation: ScannerOperation;
      InstallationId?: string;
      UserId?: string;
    };
    try {
      const context = await this.resolver.authorize(principal, {
        operation: body.operation,
        installationId: body.InstallationId,
        userId: body.UserId,
      });
      return {
        StatusCode: 'OK',
        integrationId: principal.integrationId,
        tenantId: principal.tenantId,
        ...context,
      };
    } catch (error) {
      if (error instanceof ScannerError) {
        return { StatusCode: error.soapStatusCode, code: error.code };
      }
      throw error;
    }
  }
}
@Module({
  imports: [ScannerModule],
  controllers: [ScannerFixtureController],
})
class ScannerFixtureModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply((req: ScannerRequest, _res: Response, next: NextFunction) => {
        const header = req.headers['x-test-authentication-token'];
        req.scannerAuthenticationToken =
          typeof header === 'string' ? header : undefined;
        next();
      })
      .forRoutes(ScannerFixtureController);
  }
}

type Seeded = {
  integrationId: string;
  credentials: ScannerCredentials;
  installationId: string;
};

describe('Scanner auth guard (e2e, AUT-1183)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule, ScannerFixtureModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    prisma = app.get(PrismaService);
    tenantA = await createTestTenant(prisma, 'scanner-a');
    tenantB = await createTestTenant(prisma, 'scanner-b');
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenantA.tenantId);
    await cleanupTestTenantGraph(prisma, tenantB.tenantId);
    await teardownTestApp(app, prisma);
  });

  async function seedIntegration(
    tenant: TestTenantResult,
    overrides: {
      enabledModules?: string[];
      anonymousReads?: boolean;
      revoked?: boolean;
      budget?: number;
    } = {},
  ): Promise<Seeded> {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    const pepper = resolveApiKeyPepper()!;
    const credentials = createScannerCredentials(tenant.tenantId);
    const integrationId = randomUUID();
    const digests = await hashScannerCredentials(
      integrationId,
      credentials,
      pepper,
    );
    await tenantPrisma.scannerIntegration.create({
      data: {
        id: integrationId,
        tenant_id: tenant.tenantId,
        name: 'Test scanner',
        basic_username: credentials.basicUsername,
        access_key_hash: digests.accessKeyHash,
        token_hash: digests.tokenHash,
        hash_version: digests.hashVersion,
        enabled_modules: overrides.enabledModules ?? [],
        anonymous_reads: overrides.anonymousReads ?? false,
        request_budget_per_minute: overrides.budget ?? 120,
        revoked_at: overrides.revoked ? new Date() : null,
      },
    });
    const installationId = randomUUID();
    await tenantPrisma.scannerInstallation.create({
      data: {
        tenant_id: tenant.tenantId,
        integration_id: integrationId,
        installation_id: installationId,
      },
    });
    return { integrationId, credentials, installationId };
  }

  async function linkUser(
    tenant: TestTenantResult,
    seeded: Seeded,
    role: 'SALES' | 'TECH',
    flags: { linkActive?: boolean; memberActive?: boolean } = {},
  ): Promise<string> {
    const scannerUserId = randomUUID();
    const user = await prisma.user.create({
      data: {
        firebaseUid: `e2e-scn-${scannerUserId}`,
        email: `scn-${scannerUserId}@example.com`,
        active_tenant_id: tenant.tenantId,
        memberships: {
          create: {
            tenant_id: tenant.tenantId,
            role,
            is_active: flags.memberActive ?? true,
          },
        },
      },
      select: { id: true },
    });
    await createTenantAwarePrisma(
      prisma,
      tenant.tenantId,
    ).scannerUserLink.create({
      data: {
        tenant_id: tenant.tenantId,
        integration_id: seeded.integrationId,
        scanner_user_id: scannerUserId,
        user_id: user.id,
        is_active: flags.linkActive ?? true,
      },
    });
    return scannerUserId;
  }

  const basic = (c: ScannerCredentials, key = c.accessKey) =>
    `Basic ${Buffer.from(`${c.basicUsername}:${key}`).toString('base64')}`;

  function call(
    seeded: Seeded,
    body: Record<string, unknown>,
    opts: { key?: string; token?: string } = {},
  ) {
    return request(app.getHttpServer())
      .post('/scanner-fixture/op')
      .set('Authorization', basic(seeded.credentials, opts.key))
      .set(
        'x-test-authentication-token',
        opts.token ?? seeded.credentials.authenticationToken,
      )
      .send(body);
  }

  const logCount = (tenant: TestTenantResult, integrationId: string) =>
    createTenantAwarePrisma(prisma, tenant.tenantId).scannerRequestLog.count({
      where: { integration_id: integrationId },
    });

  it('1: both secrets reach the handler with tenant, integration and installation set, and log one row', async () => {
    const seeded = await seedIntegration(tenantA, {
      enabledModules: ['ARTICLE_STORAGE_INFO'],
    });
    const userId = await linkUser(tenantA, seeded, 'SALES');

    const res = await call(seeded, {
      operation: 'TransferArticle',
      InstallationId: seeded.installationId,
      UserId: userId,
    }).expect(201);

    expect(res.body).toMatchObject({
      StatusCode: 'OK',
      tenantId: tenantA.tenantId,
      integrationId: seeded.integrationId,
    });
    expect(res.body.installationRowId).toEqual(expect.any(String));
    expect(await logCount(tenantA, seeded.integrationId)).toBe(1);
    const row = await createTenantAwarePrisma(
      prisma,
      tenantA.tenantId,
    ).scannerRequestLog.findFirstOrThrow({
      where: { integration_id: seeded.integrationId },
    });
    expect(row).toMatchObject({
      operation: 'TransferArticle',
      outcome: 'EXECUTED',
      status_code: 201,
      reason: null,
    });
    expect(row.user_link_id).not.toBeNull();
    expect(row.scanner_installation_id).not.toBeNull();
  });

  it('2: only the access key or only the token matching gives 401 without body detail, and is logged', async () => {
    const seeded = await seedIntegration(tenantA, {
      enabledModules: ['ARTICLE_STORAGE_INFO'],
    });
    const body = {
      operation: 'GetArticles',
      InstallationId: seeded.installationId,
    };

    const wrongToken = await call(seeded, body, { token: randomUUID() }).expect(
      401,
    );
    const wrongKey = await call(seeded, body, { key: 'not-the-key' }).expect(
      401,
    );

    for (const res of [wrongToken, wrongKey]) {
      expect(JSON.stringify(res.body)).not.toMatch(
        /integration|token|key|tenant/i,
      );
    }
    expect(await logCount(tenantA, seeded.integrationId)).toBe(2);
  });

  it('2b: unknown username and missing credentials give 401', async () => {
    const seeded = await seedIntegration(tenantA);
    await request(app.getHttpServer())
      .post('/scanner-fixture/op')
      .set(
        'Authorization',
        `Basic ${Buffer.from('scn_nobody:x').toString('base64')}`,
      )
      .set(
        'x-test-authentication-token',
        seeded.credentials.authenticationToken,
      )
      .send({ operation: 'GetArticles' })
      .expect(401);
    await request(app.getHttpServer())
      .post('/scanner-fixture/op')
      .send({ operation: 'GetArticles' })
      .expect(401);
    await request(app.getHttpServer())
      .post('/scanner-fixture/op')
      .set('Authorization', basic(seeded.credentials))
      .send({ operation: 'GetArticles' })
      .expect(401);
  });

  it('3: a revoked integration gets 401', async () => {
    const seeded = await seedIntegration(tenantA, {
      revoked: true,
      enabledModules: ['ARTICLE_STORAGE_INFO'],
    });
    await call(seeded, {
      operation: 'GetArticles',
      InstallationId: seeded.installationId,
    }).expect(401);
    expect(await logCount(tenantA, seeded.integrationId)).toBe(1);
  });

  it('4: an unknown InstallationId is a type-3 error', async () => {
    const seeded = await seedIntegration(tenantA, {
      enabledModules: ['ARTICLE_STORAGE_INFO'],
    });
    const userId = await linkUser(tenantA, seeded, 'SALES');
    const res = await call(seeded, {
      operation: 'TransferArticle',
      InstallationId: randomUUID(),
      UserId: userId,
    }).expect(201);
    expect(res.body).toMatchObject({
      StatusCode: 'A30901',
      code: 'SCANNER_INSTALLATION_UNKNOWN',
    });
    const row = await createTenantAwarePrisma(
      prisma,
      tenantA.tenantId,
    ).scannerRequestLog.findFirstOrThrow({
      where: { integration_id: seeded.integrationId },
    });
    expect(row).toMatchObject({
      outcome: 'REFUSED',
      reason: 'SCANNER_INSTALLATION_UNKNOWN',
    });
  });

  it('5: unlinked or inactive users get a type-3 error on writes; reads pass only with anonymous_reads', async () => {
    const closed = await seedIntegration(tenantA, {
      enabledModules: ['ARTICLE_STORAGE_INFO'],
    });
    const inactiveLink = await linkUser(tenantA, closed, 'SALES', {
      linkActive: false,
    });
    const inactiveMember = await linkUser(tenantA, closed, 'SALES', {
      memberActive: false,
    });
    const base = { InstallationId: closed.installationId };

    for (const UserId of [
      randomUUID(),
      inactiveLink,
      inactiveMember,
      undefined,
    ]) {
      const write = await call(closed, {
        ...base,
        operation: 'TransferArticle',
        UserId,
      }).expect(201);
      // A deactivated link is a blocked one and says so (AUT-3507).
      const code = UserId === inactiveLink ? 'A30908' : 'A30902';
      expect(write.body.StatusCode).toBe(code);
      const read = await call(closed, {
        ...base,
        operation: 'GetArticles',
        UserId,
      }).expect(201);
      expect(read.body.StatusCode).toBe(code);
    }

    const open = await seedIntegration(tenantA, {
      enabledModules: ['ARTICLE_STORAGE_INFO'],
      anonymousReads: true,
    });
    const anonymousRead = await call(open, {
      operation: 'GetArticles',
      InstallationId: open.installationId,
    }).expect(201);
    expect(anonymousRead.body).toMatchObject({
      StatusCode: 'OK',
      userLinkId: null,
    });
    const anonymousWrite = await call(open, {
      operation: 'TransferArticle',
      InstallationId: open.installationId,
    }).expect(201);
    expect(anonymousWrite.body.StatusCode).toBe('A30902');
  });

  it('5b: the linked user needs the permission of the operation', async () => {
    const seeded = await seedIntegration(tenantA, {
      enabledModules: ['ARTICLE_STORAGE_INFO'],
    });
    const tech = await linkUser(tenantA, seeded, 'TECH');
    const sales = await linkUser(tenantA, seeded, 'SALES');
    const base = {
      operation: 'TransferArticle',
      InstallationId: seeded.installationId,
    };

    expect(
      (await call(seeded, { ...base, UserId: tech }).expect(201)).body,
    ).toMatchObject({ StatusCode: 'A30904' });
    expect(
      (await call(seeded, { ...base, UserId: sales }).expect(201)).body
        .StatusCode,
    ).toBe('OK');
  });

  it('6: every request of a known integration leaves exactly one row, with no body column', async () => {
    const seeded = await seedIntegration(tenantA, {
      enabledModules: ['ARTICLE_STORAGE_INFO'],
    });
    await call(seeded, {
      operation: 'GetArticles',
      InstallationId: seeded.installationId,
      secret: 'payload-marker',
    });
    await call(seeded, { operation: 'GetArticles' }, { token: randomUUID() });
    await call(seeded, {
      operation: 'GetArticles',
      InstallationId: randomUUID(),
    });
    expect(await logCount(tenantA, seeded.integrationId)).toBe(3);

    const columns = await prisma.$queryRawUnsafe<{ column_name: string }[]>(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'scanner_request_logs'`,
    );
    expect(
      columns
        .map((c) => c.column_name)
        .filter((n) => /body|payload|xml|secret|token|key/i.test(n)),
    ).toEqual([]);
    const rows = JSON.stringify(
      await createTenantAwarePrisma(
        prisma,
        tenantA.tenantId,
      ).scannerRequestLog.findMany({
        where: { integration_id: seeded.integrationId },
      }),
    );
    expect(rows).not.toContain('payload-marker');
    expect(rows).not.toContain(seeded.credentials.accessKey);
    expect(rows).not.toContain(seeded.credentials.authenticationToken);
  });

  it('7: tenant A secrets never resolve tenant B', async () => {
    const a = await seedIntegration(tenantA, {
      enabledModules: ['ARTICLE_STORAGE_INFO'],
      anonymousReads: true,
    });
    const b = await seedIntegration(tenantB, {
      enabledModules: ['ARTICLE_STORAGE_INFO'],
      anonymousReads: true,
    });

    const own = await call(a, {
      operation: 'GetArticles',
      InstallationId: a.installationId,
    }).expect(201);
    expect(own.body.tenantId).toBe(tenantA.tenantId);
    const crossInstallation = await call(a, {
      operation: 'GetArticles',
      InstallationId: b.installationId,
    }).expect(201);
    expect(crossInstallation.body.StatusCode).toBe('A30901');
    await call(
      a,
      { operation: 'GetArticles', InstallationId: b.installationId },
      { key: b.credentials.accessKey },
    ).expect(401);
    await call(
      a,
      { operation: 'GetArticles', InstallationId: b.installationId },
      { token: b.credentials.authenticationToken },
    ).expect(401);
    const claimsB = `scn_${tenantB.tenantId}_${a.credentials.basicUsername.split('_')[2]}`;
    await request(app.getHttpServer())
      .post('/scanner-fixture/op')
      .set(
        'Authorization',
        `Basic ${Buffer.from(`${claimsB}:${a.credentials.accessKey}`).toString('base64')}`,
      )
      .set('x-test-authentication-token', a.credentials.authenticationToken)
      .send({ operation: 'GetArticles', InstallationId: a.installationId })
      .expect(401);
    expect(await logCount(tenantB, b.integrationId)).toBe(0);
  });

  it('feature flags: modules are off by default and a disabled module is a type-3 error', async () => {
    const none = await seedIntegration(tenantA, { anonymousReads: true });
    const res = await call(none, {
      operation: 'GetArticles',
      InstallationId: none.installationId,
    }).expect(201);
    expect(res.body).toMatchObject({
      StatusCode: 'A30903',
      code: 'SCANNER_MODULE_DISABLED',
    });

    const partial = await seedIntegration(tenantA, {
      enabledModules: ['ARTICLE_STORAGE_INFO'],
      anonymousReads: true,
    });
    expect(
      (
        await call(partial, {
          operation: 'GetArticles',
          InstallationId: partial.installationId,
        })
      ).body.StatusCode,
    ).toBe('OK');
    expect(
      (
        await call(partial, {
          operation: 'GetInventoryAcquisition',
          InstallationId: partial.installationId,
        })
      ).body.StatusCode,
    ).toBe('A30903');
  });

  it('applies the per-integration budget', async () => {
    const seeded = await seedIntegration(tenantA, {
      budget: 2,
      enabledModules: ['ARTICLE_STORAGE_INFO'],
      anonymousReads: true,
    });
    const body = {
      operation: 'GetArticles',
      InstallationId: seeded.installationId,
    };
    await call(seeded, body).expect(201);
    await call(seeded, body).expect(201);
    const limited = await call(seeded, body).expect(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });

  it('stores digests only', async () => {
    const seeded = await seedIntegration(tenantA);
    const row = await createTenantAwarePrisma(
      prisma,
      tenantA.tenantId,
    ).scannerIntegration.findFirstOrThrow({
      where: { id: seeded.integrationId },
    });
    const serialised = JSON.stringify(row);
    expect(serialised).not.toContain(seeded.credentials.accessKey);
    expect(serialised).not.toContain(seeded.credentials.authenticationToken);
  });

  it('anti: no session fallback, and ADR-0026 api_keys stay untouched', async () => {
    const seeded = await seedIntegration(tenantA, {
      enabledModules: ['ARTICLE_STORAGE_INFO'],
      anonymousReads: true,
    });
    const authService = app.get(AuthService);
    const session = `Bearer ${createTestAuthToken(authService, tenantA, { role: 'ADMIN' })}`;

    await request(app.getHttpServer())
      .post('/scanner-fixture/op')
      .set('Authorization', session)
      .set(
        'x-test-authentication-token',
        seeded.credentials.authenticationToken,
      )
      .send({ operation: 'GetArticles', InstallationId: seeded.installationId })
      .expect(401);
    await call(seeded, {
      operation: 'GetArticles',
      InstallationId: seeded.installationId,
    }).expect(201);

    expect(
      await createTenantAwarePrisma(
        prisma,
        tenantA.tenantId,
      ).tenantApiKey.count(),
    ).toBe(0);
  });
});
