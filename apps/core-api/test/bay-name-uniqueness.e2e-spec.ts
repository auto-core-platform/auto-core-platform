import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const BAYS = '/api/bays';

/** AUT-2152: bay names are unique per tenant and site regardless of case and whitespace. */
describe('Bay name uniqueness (AUT-2152 e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;
  let mainSiteId: string;
  let otherSiteId: string;
  let tokenA: string;
  let tokenB: string;

  const create = (token: string, tenant: TestTenantResult, name: string) =>
    request(app.getHttpServer())
      .post(BAYS)
      .set({
        Authorization: `Bearer ${token}`,
        'x-tenant-id': tenant.tenantId,
      })
      .send({ name });

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const authService = app.get(AuthService);
    tenantA = await createTestTenant(prisma, 'aut2152-bay-a');
    tenantB = await createTestTenant(prisma, 'aut2152-bay-b');
    tokenA = createTestAuthToken(authService, tenantA);
    tokenB = createTestAuthToken(authService, tenantB);
    mainSiteId = await resolveTestMainSiteId(prisma, tenantA.tenantId);

    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const main = await tenantPrisma.site.findFirstOrThrow({
      where: { id: mainSiteId },
    });
    const member = await tenantPrisma.siteMembership.findFirstOrThrow({
      where: { site_id: mainSiteId },
    });
    const other = await tenantPrisma.site.create({
      data: {
        tenant_id: tenantA.tenantId,
        legal_entity_id: main.legal_entity_id,
        code: 'SIDE',
        name: 'Second site',
        timezone: 'Europe/Vienna',
        slot_minutes: 30,
        holiday_country_iso: 'AT',
        is_active: true,
      },
    });
    await tenantPrisma.siteMembership.create({
      data: {
        tenant_id: tenantA.tenantId,
        user_id: member.user_id,
        site_id: other.id,
        is_active: true,
      },
    });
    otherSiteId = other.id;
  });

  afterAll(async () => {
    try {
      for (const tenant of [tenantA, tenantB]) {
        if (tenant) await cleanupTestTenantGraph(prisma, tenant.tenantId);
      }
    } finally {
      await teardownTestApp(app, prisma);
    }
  });

  it('rejects a name that differs only by case or surrounding whitespace with a 409 field error', async () => {
    await create(tokenA, tenantA, 'Bühne 3').expect(201);

    for (const name of ['bühne 3', ' BÜHNE 3 ']) {
      const res = await create(tokenA, tenantA, name).expect(409);
      expect(res.body).toMatchObject({
        code: 'BAY_NAME_EXISTS',
        field: 'name',
      });
    }
  });

  it('allows the same name at another site and in another tenant', async () => {
    await prisma.user.update({
      where: { firebaseUid: tenantA.firebaseUid },
      data: { active_site_id: otherSiteId },
    });
    await create(tokenA, tenantA, 'bühne 3').expect(201);
    await create(tokenB, tenantB, 'BÜHNE 3').expect(201);
  });
  it('AUT-2584: a 61 character name answers 400 with max 60 and the field issue', async () => {
    const res = await create(tokenA, tenantA, 'x'.repeat(61)).expect(400);
    expect(res.body.code).toBe('MASTER_DATA_FIELD_TOO_LONG');
    expect(res.body.params).toEqual({ max: '60' });
    expect(res.body.field_issues).toEqual([
      { field: 'name', code: 'MASTER_DATA_FIELD_TOO_LONG' },
    ]);
  });

  it('AUT-2584: sort order 10000 answers 400 with min 0 and max 9999', async () => {
    const res = await create(tokenA, tenantA, 'Sort limit bay')
      .send({ name: 'Sort limit bay', sortOrder: 10000 })
      .expect(400);
    expect(res.body.code).toBe('VALUE_OUT_OF_RANGE');
    expect(res.body.params).toEqual({ min: '0', max: '9999' });
  });
});
