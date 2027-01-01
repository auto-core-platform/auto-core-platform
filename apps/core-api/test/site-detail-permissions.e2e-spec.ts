import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createSiteMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const BILLING = {
  iban: 'AT611904300234573201',
  bic: 'BKAUATWW',
  vat_id: 'ATU12345678',
  tax_number: '12 345/6789',
};

type SiteRole = 'ADMIN' | 'ACCOUNTING' | 'SALES' | 'TECH';

/** AUT-3396: `GET /sites/:id` carries billing data and members only with their own permission. */
describe('Site detail permissions (AUT-3396 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let foreign: Awaited<ReturnType<typeof createTestTenant>>;
  let siteId: string;
  let otherSiteId: string;
  let foreignSiteId: string;
  let outsider: string;
  const bearers = {} as Record<SiteRole | 'OWNER', string>;

  const getSite = (id: string, auth: string) =>
    request(app.getHttpServer())
      .get(`/api/sites/${id}`)
      .set('Authorization', auth);

  const mainSiteId = async (tenantId: string) =>
    (
      await createTenantAwarePrisma(basePrisma, tenantId).site.findFirstOrThrow(
        {
          where: { tenant_id: tenantId },
        },
      )
    ).id;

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
    tenant = await createTestTenant(basePrisma, 'aut3396');
    foreign = await createTestTenant(basePrisma, 'aut3396-foreign');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    siteId = await mainSiteId(tenant.tenantId);
    foreignSiteId = await mainSiteId(foreign.tenantId);
    const site = await prisma.site.findFirstOrThrow({
      where: { id: siteId, tenant_id: tenant.tenantId },
    });
    await prisma.legalEntity.update({
      where: { id: site.legal_entity_id, tenant_id: tenant.tenantId },
      data: BILLING,
    });
    otherSiteId = (
      await prisma.site.create({
        data: {
          tenant_id: tenant.tenantId,
          legal_entity_id: site.legal_entity_id,
          code: 'OTHER',
          name: 'Other site',
        },
      })
    ).id;
    bearers.OWNER = `Bearer ${createTestAuthToken(authService, tenant)}`;
    for (const role of ['ADMIN', 'ACCOUNTING', 'SALES', 'TECH'] as SiteRole[]) {
      bearers[role] = await createSiteMemberBearer(
        basePrisma,
        authService,
        tenant,
        role,
        siteId,
      );
    }
    outsider = await createMemberBearer(
      basePrisma,
      authService,
      foreign,
      'SALES',
    );
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await cleanupTestTenantGraph(
      createTenantAwarePrisma(basePrisma, foreign.tenantId),
      foreign.tenantId,
    );
    await teardownTestApp(app);
  });

  it.each([
    ['OWNER', true, true],
    ['ADMIN', true, true],
    ['ACCOUNTING', true, false],
    ['SALES', false, false],
  ] as const)(
    '%s reads the site: billing data %s, members %s',
    async (role, billing, members) => {
      const { body, text } = await getSite(siteId, bearers[role]).expect(200);

      expect(body).toMatchObject({
        id: siteId,
        code: expect.any(String),
        name: expect.any(String),
        timezone: expect.any(String),
        openingHours: expect.any(Array),
        legal_entity: { name: expect.any(String) },
      });
      for (const [field, value] of Object.entries(BILLING)) {
        expect(body.legal_entity[field]).toBe(billing ? value : undefined);
      }
      expect('memberships' in body).toBe(members);
      expect(text.includes('@example.com')).toBe(members);
    },
  );

  it('lists the active sites for ACCOUNTING, but not the admin list', async () => {
    const list = (query: string) =>
      request(app.getHttpServer())
        .get(`/api/sites${query}`)
        .set('Authorization', bearers.ACCOUNTING);

    const { body } = await list('').expect(200);
    expect(body.map((site: { id: string }) => site.id)).toEqual(
      expect.arrayContaining([siteId, otherSiteId]),
    );
    await list('?includeInactive=true').expect(403);
  });

  it('refuses the mechanic', async () => {
    await getSite(siteId, bearers.TECH).expect(403);
  });

  it('refuses a site the member does not work on', async () => {
    await getSite(otherSiteId, bearers.SALES).expect(403);
  });

  it('keeps sites of another tenant closed', async () => {
    await getSite(foreignSiteId, bearers.OWNER).expect(403);
    await getSite(siteId, outsider).expect(403);
  });
});
