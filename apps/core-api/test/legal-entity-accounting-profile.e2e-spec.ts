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
  type TestTenantResult,
} from './tenant-test-utils.js';
import { createRoleBearer } from './helpers/role-session.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Legal entity accounting profile (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let authService: AuthService;
  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();

    prisma = app.get<PrismaService>(PrismaService);
    authService = app.get<AuthService>(AuthService);
  });

  beforeEach(async () => {
    tenantA = await createTestTenant(prisma, 'aut297ap-ta');
    tenantB = await createTestTenant(prisma, 'aut297ap-tb');
  });

  afterEach(async () => {
    await cleanupTestTenantGraph(prisma, tenantA.tenantId).catch(
      () => undefined,
    );
    await cleanupTestTenantGraph(prisma, tenantB.tenantId).catch(
      () => undefined,
    );
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  function authHeader(tenant: TestTenantResult) {
    return `Bearer ${createTestAuthToken(authService, tenant)}`;
  }

  it('creates a default profile on first GET and reports incomplete readiness', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const entity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId },
    });

    const response = await request(app.getHttpServer())
      .get(`/legal-entities/${entity.id}/accounting-profile`)
      .set('Authorization', authHeader(tenantA))
      .expect(200);

    expect(response.body.legal_entity_id).toBe(entity.id);
    expect(response.body.version).toBe(1);
    expect(response.body.is_enabled).toBe(false);
    expect(response.body.mapping_rules).toEqual([]);
    expect(response.body.mapping_readiness.is_ready).toBe(false);
    expect(response.body.required_source_categories.length).toBeGreaterThan(0);
  });

  it('AUT-3473: ACCOUNTING reads the profile but cannot change it, SALES cannot read it', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const entity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId },
    });
    const group = await tenantPrisma.revenueGroup.create({
      data: {
        tenant_id: tenantA.tenantId,
        name: 'Werkstatt',
        tax_rate: '20',
        account_number: '4000',
      },
    });
    const site = await tenantPrisma.site.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId },
    });
    const bearerFor = async (role: 'ACCOUNTING' | 'SALES') =>
      `Bearer ${await createRoleBearer(app, prisma, tenantA, site.id, role)}`;
    const accounting = await bearerFor('ACCOUNTING');
    const sales = await bearerFor('SALES');
    const url = `/legal-entities/${entity.id}/accounting-profile`;

    const read = await request(app.getHttpServer())
      .get(url)
      .set('Authorization', accounting)
      .expect(200);
    expect(read.body.mapping_readiness.unmapped_categories).toContain(
      `revenue_group:${group.id}`,
    );
    await request(app.getHttpServer())
      .patch(url)
      .set('Authorization', accounting)
      .send({ expectedVersion: read.body.version, clientNumber: '1' })
      .expect(403);
    await request(app.getHttpServer())
      .get(url)
      .set('Authorization', sales)
      .expect(403);
  });

  it('allows OWNER/ADMIN to save incomplete profile fields', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const entity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId },
    });

    const initial = await request(app.getHttpServer())
      .get(`/legal-entities/${entity.id}/accounting-profile`)
      .set('Authorization', authHeader(tenantA))
      .expect(200);

    const response = await request(app.getHttpServer())
      .patch(`/legal-entities/${entity.id}/accounting-profile`)
      .set('Authorization', authHeader(tenantA))
      .send({
        expectedVersion: initial.body.version,
        advisorNumber: '12345',
        clientNumber: '1',
      })
      .expect(200);

    expect(response.body.advisor_number).toBe('12345');
    expect(response.body.client_number).toBe('1');
    expect(response.body.version).toBe(2);
    expect(response.body.mapping_readiness.is_ready).toBe(false);
  });

  it('AUT-4535: saves the date of supply switch, and readiness stops hinting at it', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const entity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId },
    });
    await tenantPrisma.legalEntity.update({
      where: { id: entity.id },
      data: { country_iso: 'DE' },
    });
    const url = `/legal-entities/${entity.id}/accounting-profile`;
    const patch = (body: object) =>
      request(app.getHttpServer())
        .patch(url)
        .set('Authorization', authHeader(tenantA))
        .send(body)
        .expect(200);
    // Any valid range will do: the hint does not depend on the documents.
    const day = entity.createdAt.toISOString().slice(0, 10);
    const supplyPeriodOff = async () => {
      const response = await request(app.getHttpServer())
        .get('/finance/accounting-export-readiness')
        .query({
          legalEntityId: entity.id,
          dateFrom: day,
          dateTo: day,
        })
        .set('Authorization', authHeader(tenantA))
        .expect(200);
      return response.body.exportProfile.supplyPeriodOff as boolean;
    };
    const initial = await request(app.getHttpServer())
      .get(url)
      .set('Authorization', authHeader(tenantA))
      .expect(200);
    expect(await supplyPeriodOff()).toBe(true);

    const on = await patch({
      expectedVersion: initial.body.version,
      serializerParams: { datev: { writeSupplyPeriod: true } },
    });
    expect(on.body.serializer_params.datev.writeSupplyPeriod).toBe(true);
    expect(await supplyPeriodOff()).toBe(false);

    const off = await patch({
      expectedVersion: on.body.version,
      serializerParams: { datev: { writeSupplyPeriod: false } },
    });
    expect(off.body.serializer_params.datev?.writeSupplyPeriod).toBeUndefined();
    expect(await supplyPeriodOff()).toBe(true);
  });

  it('drops incomplete mapping rules while saving other profile fields', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const entity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId },
    });

    const initial = await request(app.getHttpServer())
      .get(`/legal-entities/${entity.id}/accounting-profile`)
      .set('Authorization', authHeader(tenantA))
      .expect(200);

    const response = await request(app.getHttpServer())
      .patch(`/legal-entities/${entity.id}/accounting-profile`)
      .set('Authorization', authHeader(tenantA))
      .send({
        expectedVersion: initial.body.version,
        advisorNumber: '12345',
        mappingRules: [
          {
            sourceCategoryKey: 'labor',
            sourceCategoryLabel: 'Labor',
            taxMode: 'STANDARD',
            taxRate: '20.00',
            revenueAccount: '',
            taxTreatment: 'automatic',
          },
        ],
      })
      .expect(200);

    expect(response.body.advisor_number).toBe('12345');
    expect(response.body.mapping_rules).toEqual([]);
    expect(response.body.mapping_readiness.is_ready).toBe(false);
  });

  it('rejects enabling DATEV export before mapping readiness is complete', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const entity = await tenantPrisma.legalEntity.create({
      data: {
        tenant_id: tenantA.tenantId,
        name: 'Berlin Motors GmbH',
        country_iso: 'DE',
        is_active: true,
      },
    });

    const initial = await request(app.getHttpServer())
      .get(`/legal-entities/${entity.id}/accounting-profile`)
      .set('Authorization', authHeader(tenantA))
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/legal-entities/${entity.id}/accounting-profile`)
      .set('Authorization', authHeader(tenantA))
      .send({
        expectedVersion: initial.body.version,
        isEnabled: true,
      })
      .expect(400);
  });

  it('rejects saving an enabled DATEV profile once its mapping is incomplete', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const entity = await tenantPrisma.legalEntity.create({
      data: {
        tenant_id: tenantA.tenantId,
        name: 'Hamburg Motors GmbH',
        country_iso: 'DE',
        is_active: true,
      },
    });

    const initial = await request(app.getHttpServer())
      .get(`/legal-entities/${entity.id}/accounting-profile`)
      .set('Authorization', authHeader(tenantA))
      .expect(200);

    await tenantPrisma.legalEntityAccountingProfile.update({
      where: {
        tenant_id_legal_entity_id: {
          tenant_id: tenantA.tenantId,
          legal_entity_id: entity.id,
        },
      },
      data: { is_enabled: true },
    });

    await request(app.getHttpServer())
      .patch(`/legal-entities/${entity.id}/accounting-profile`)
      .set('Authorization', authHeader(tenantA))
      .send({
        expectedVersion: initial.body.version,
        advisorNumber: '12345',
        isEnabled: true,
      })
      .expect(400);
  });

  it('returns 404 for another tenant legal entity', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const entity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId },
    });

    await request(app.getHttpServer())
      .get(`/legal-entities/${entity.id}/accounting-profile`)
      .set('Authorization', authHeader(tenantB))
      .expect(404);
  });

  it('rejects stale expectedVersion with 409', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const entity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId },
    });

    const initial = await request(app.getHttpServer())
      .get(`/legal-entities/${entity.id}/accounting-profile`)
      .set('Authorization', authHeader(tenantA))
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/legal-entities/${entity.id}/accounting-profile`)
      .set('Authorization', authHeader(tenantA))
      .send({
        expectedVersion: initial.body.version + 99,
        advisorNumber: '99999',
      })
      .expect(409);
  });
});
