import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { RksvMode } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SETTLEMENT_ERROR_CODES } from '../src/settlement/settlement.constants.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Legal entity seller identity (e2e)', () => {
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
    tenantA = await createTestTenant(prisma, 'aut297-ta');
    tenantB = await createTestTenant(prisma, 'aut297-tb');
  });

  afterEach(async () => {
    await cleanupTestTenantGraph(prisma, tenantA.tenantId).catch(() => undefined);
    await cleanupTestTenantGraph(prisma, tenantB.tenantId).catch(() => undefined);
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  function authHeader(tenant: TestTenantResult) {
    return `Bearer ${createTestAuthToken(authService, tenant)}`;
  }

  it('allows blank email on incomplete seller settings', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const entity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId },
    });

    const response = await request(app.getHttpServer())
      .patch(`/legal-entities/${entity.id}`)
      .set('Authorization', authHeader(tenantA))
      .send({
        email: '',
        addressStreet: 'Hauptstraße 1',
      })
      .expect(200);

    expect(response.body.email).toBeNull();
    expect(response.body.address_street).toBe('Hauptstraße 1');
  });

  it('allows OWNER/ADMIN to save incomplete seller settings', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const entity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId },
    });

    const response = await request(app.getHttpServer())
      .patch(`/legal-entities/${entity.id}`)
      .set('Authorization', authHeader(tenantA))
      .send({
        addressStreet: 'Hauptstraße 1',
        addressZip: '1010',
        addressCity: 'Wien',
      })
      .expect(200);

    expect(response.body.address_street).toBe('Hauptstraße 1');
    expect(response.body.seller_readiness.is_ready).toBe(false);
    expect(response.body.seller_readiness.missing_fields).toContain('vat_id');
  });

  it('stores UID compact and uppercase like the IBAN', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const entity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId },
    });

    const response = await request(app.getHttpServer())
      .patch(`/legal-entities/${entity.id}`)
      .set('Authorization', authHeader(tenantA))
      .send({ vatId: 'atu 1234 5678', iban: 'at61 1904 3002 3457 3201' })
      .expect(200);

    expect(response.body).toEqual(
      expect.objectContaining({
        vat_id: 'ATU12345678',
        iban: 'AT611904300234573201',
      }),
    );
  });

  it('rejects malformed supplied bank and tax identifiers', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const entity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId },
    });

    await request(app.getHttpServer())
      .patch(`/legal-entities/${entity.id}`)
      .set('Authorization', authHeader(tenantA))
      .send({ vatId: 'AT123' })
      .expect(400);

    await request(app.getHttpServer())
      .patch(`/legal-entities/${entity.id}`)
      .set('Authorization', authHeader(tenantA))
      .send({ iban: 'AT00INVALID' })
      .expect(400);
  });

  it('keeps saved address fields when a later PATCH is rejected with field issues', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const entity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId },
    });

    await request(app.getHttpServer())
      .patch(`/legal-entities/${entity.id}`)
      .set('Authorization', authHeader(tenantA))
      .send({ addressStreet: 'Annenstraße 12', addressZip: '8020', addressCity: 'Graz' })
      .expect(200);

    const rejected = await request(app.getHttpServer())
      .patch(`/legal-entities/${entity.id}`)
      .set('Authorization', authHeader(tenantA))
      .send({ iban: 'AT61 1904 3002 3457 3200', vatId: 'ATU1234' })
      .expect(400);

    expect(rejected.body.code).toBe('LEGAL_ENTITY_VALIDATION_FAILED');
    expect(rejected.body.field_issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'iban', code: 'LEGAL_ENTITY_IBAN_INVALID' }),
        expect.objectContaining({ field: 'vatId', code: 'LEGAL_ENTITY_VAT_ID_INVALID' }),
      ]),
    );

    const reloaded = await request(app.getHttpServer())
      .get('/legal-entities')
      .set('Authorization', authHeader(tenantA))
      .expect(200);
    const stored = (reloaded.body as Array<Record<string, unknown>>).find(
      (item) => item.id === entity.id,
    );
    expect(stored).toMatchObject({
      address_street: 'Annenstraße 12',
      address_zip: '8020',
      address_city: 'Graz',
      iban: null,
      vat_id: null,
    });
  });

  it('keeps the other admin IBAN on a phone-only PATCH and audits only the phone (AUT-3391)', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const entity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId },
    });
    const patch = (body: Record<string, string>) =>
      request(app.getHttpServer())
        .patch(`/legal-entities/${entity.id}`)
        .set('Authorization', authHeader(tenantA))
        .send(body)
        .expect(200);

    await patch({ iban: 'DE89 3704 0044 0532 0130 00' });
    await request(app.getHttpServer())
      .patch(`/legal-entities/${entity.id}`)
      .set('Authorization', authHeader(tenantB))
      .send({ phone: '+43 1 999' })
      .expect(404);
    const response = await patch({ phone: '+43 316 123456' });

    expect(response.body).toMatchObject({
      iban: 'DE89370400440532013000',
      phone: '+43 316 123456',
    });
    const audits = await tenantPrisma.auditLog.findMany({
      where: { tenant_id: tenantA.tenantId, entity_type: 'LegalEntity', entity_id: entity.id },
    });
    const phoneAudit = audits.filter((row) => JSON.stringify(row.after).includes('+43 316 123456'));
    expect(phoneAudit).toHaveLength(1);
    expect(phoneAudit[0].changed_fields).toContain('phone');
    expect(phoneAudit[0].changed_fields).not.toContain('iban');
  });

  it('forbids non-admin members from updating seller settings', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const entity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId },
    });
    const salesUser = await tenantPrisma.user.create({
      data: {
        firebaseUid: `aut297-sales-${tenantA.tenantId}`,
        email: `aut297-sales-${tenantA.tenantId}@example.com`,
        active_tenant_id: tenantA.tenantId,
        memberships: {
          create: {
            tenant_id: tenantA.tenantId,
            role: 'SALES',
            is_active: true,
          },
        },
      },
    });

    await request(app.getHttpServer())
      .patch(`/legal-entities/${entity.id}`)
      .set(
        'Authorization',
        `Bearer ${createTestAuthToken(authService, {
          ...tenantA,
          firebaseUid: salesUser.firebaseUid!,
          email: salesUser.email,
        })}`,
      )
      .send({ addressStreet: 'Blocked Street' })
      .expect(403);
  });

  it('returns 404 for another tenant legal entity', async () => {
    const tenantBPrisma = createTenantAwarePrisma(prisma, tenantB.tenantId);
    const foreignEntity = await tenantBPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantB.tenantId },
    });

    await request(app.getHttpServer())
      .patch(`/legal-entities/${foreignEntity.id}`)
      .set('Authorization', authHeader(tenantA))
      .send({ addressStreet: 'Should not apply' })
      .expect(404);
  });

  it('marks a complete DE profile as ready', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const entity = await tenantPrisma.legalEntity.create({
      data: {
        tenant_id: tenantA.tenantId,
        name: 'Berlin Motors GmbH',
        country_iso: 'DE',
        is_active: true,
      },
    });

    const response = await request(app.getHttpServer())
      .patch(`/legal-entities/${entity.id}`)
      .set('Authorization', authHeader(tenantA))
      .send({
        addressStreet: 'Unter den Linden 1',
        addressZip: '10117',
        addressCity: 'Berlin',
        taxNumber: '12/345/67890',
        paymentTermsDays: 14,
        paymentTermsText: 'Payable within 14 days',
      })
      .expect(200);

    expect(response.body.seller_readiness.is_ready).toBe(true);
    expect(response.body.seller_readiness.missing_fields).toEqual([]);
  });

  it('rejects setting rksvMode to REQUIRED_ACP_RKSV with 422 ACP_RKSV_UNAVAILABLE in default config', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const entity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId },
    });

    const response = await request(app.getHttpServer())
      .patch(`/legal-entities/${entity.id}`)
      .set('Authorization', authHeader(tenantA))
      .send({ rksvMode: RksvMode.REQUIRED_ACP_RKSV })
      .expect(422);

    expect(response.body.code).toBe(SETTLEMENT_ERROR_CODES.ACP_RKSV_UNAVAILABLE);
    const reloaded = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId, id: entity.id },
    });
    expect(reloaded.rksv_mode).not.toBe(RksvMode.REQUIRED_ACP_RKSV);
  });

  it.each([
    RksvMode.OFF,
    RksvMode.UNKNOWN,
    RksvMode.REQUIRED_EXTERNAL_KASSE,
  ])('allows setting rksvMode to %s with 200', async (mode) => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const entity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId },
    });

    const response = await request(app.getHttpServer())
      .patch(`/legal-entities/${entity.id}`)
      .set('Authorization', authHeader(tenantA))
      .send({ rksvMode: mode })
      .expect(200);

    expect(response.body.rksv_mode).toBe(mode);
  });

  it('allows PATCH of other seller fields when stored rksv_mode is already REQUIRED_ACP_RKSV', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const entity = await tenantPrisma.legalEntity.create({
      data: {
        tenant_id: tenantA.tenantId,
        name: 'Stored ACP RKSV GmbH',
        country_iso: 'AT',
        is_active: true,
        rksv_mode: RksvMode.REQUIRED_ACP_RKSV,
      },
    });

    const response = await request(app.getHttpServer())
      .patch(`/legal-entities/${entity.id}`)
      .set('Authorization', authHeader(tenantA))
      .send({
        rksvMode: RksvMode.REQUIRED_ACP_RKSV,
        addressStreet: 'Ringstraße 10',
      })
      .expect(200);

    expect(response.body.rksv_mode).toBe(RksvMode.REQUIRED_ACP_RKSV);
    expect(response.body.address_street).toBe('Ringstraße 10');
  });

  it('rejects PATCH /legal-entities/:id without payment terms (null) with 400', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const entity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId },
    });

    await request(app.getHttpServer())
      .patch(`/legal-entities/${entity.id}`)
      .set('Authorization', authHeader(tenantA))
      .send({ paymentTermsDays: null })
      .expect(400);
  });

  it('allows explicit 0 paymentTermsDays (due on receipt) via PATCH /legal-entities/:id', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const entity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId },
    });

    const response = await request(app.getHttpServer())
      .patch(`/legal-entities/${entity.id}`)
      .set('Authorization', authHeader(tenantA))
      .send({ paymentTermsDays: 0 })
      .expect(200);

    expect(response.body.payment_terms_days).toBe(0);
  });
});

