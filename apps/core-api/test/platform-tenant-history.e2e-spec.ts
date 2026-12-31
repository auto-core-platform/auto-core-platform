import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestUsers,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestPlatformAdmin,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './helpers/firebase-auth-e2e-mocks.js';
import { cleanupE2eTenantGraph, teardownTestApp } from './test-lifecycle.js';

type HistoryBody = {
  data: Array<{
    action: string;
    actorEmail: string | null;
    changes: Array<{
      field: string;
      before: string | null;
      after: string | null;
    }>;
  }>;
};

describe('platform tenant history (AUT-1511)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let authService: AuthService;
  let target: TestTenantResult;
  let platformUserId: string;
  let platformEmail: string;
  let platformToken: string;

  beforeAll(async () => {
    stubFirebaseAdminAuthForCustomClaimsE2e();
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    authService = app.get(AuthService);
  });

  beforeEach(async () => {
    target = await createTestTenant(prisma, 'platform-history');
    const admin = await createTestPlatformAdmin(prisma);
    platformUserId = admin.userId;
    platformEmail = admin.email;
    platformToken = authService.createTestToken({
      sub: admin.firebaseUid,
      email: admin.email,
      platformRole: 'SUPER_ADMIN',
    });
  });

  afterEach(async () => {
    await cleanupTestUsers(prisma, [platformUserId]);
    await cleanupE2eTenantGraph(prisma, target.tenantId);
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  const history = async () =>
    (
      await request(app.getHttpServer())
        .get(`/api/platform/tenants/${target.tenantId}/history`)
        .set('Authorization', `Bearer ${platformToken}`)
        .expect(200)
    ).body as HistoryBody;

  it('returns an empty history for a tenant without platform changes', async () => {
    await expect(history()).resolves.toEqual({ data: [] });
  });

  it('records deactivate and reactivate as two entries on the target tenant', async () => {
    for (const isActive of [false, true]) {
      await request(app.getHttpServer())
        .patch(`/api/platform/tenants/${target.tenantId}`)
        .set('Authorization', `Bearer ${platformToken}`)
        .send({ isActive })
        .expect(200);
    }

    const body = await history();

    expect(body.data).toHaveLength(2);
    expect(body.data[0]).toMatchObject({
      action: 'UPDATE',
      actorEmail: platformEmail,
      changes: [{ field: 'isActive', before: 'false', after: 'true' }],
    });
    expect(body.data[1].changes).toEqual([
      { field: 'isActive', before: 'true', after: 'false' },
    ]);
    const rows = await createTenantAwarePrisma(
      prisma,
      target.tenantId,
    ).auditLog.findMany({
      where: { entity_type: 'Tenant', entity_id: target.tenantId },
    });
    expect(rows.map((row) => row.tenant_id)).toEqual([
      target.tenantId,
      target.tenantId,
    ]);
  });

  it('records the switch of the counter collective invoice (AUT-4526)', async () => {
    const res = await request(app.getHttpServer())
      .patch(`/api/platform/tenants/${target.tenantId}`)
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ counterCollectiveBillingEnabled: true })
      .expect(200);
    expect(res.body.counterCollectiveBillingEnabled).toBe(true);

    const body = await history();
    expect(body.data.map((entry) => entry.changes)).toEqual([
      [
        {
          field: 'counterCollectiveBillingEnabled',
          before: 'false',
          after: 'true',
        },
      ],
    ]);
  });

  it('returns 403 for a tenant ADMIN without a platform admin row', async () => {
    const adminToken = createTestAuthToken(authService, target);

    await request(app.getHttpServer())
      .get(`/api/platform/tenants/${target.tenantId}/history`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(403);
  });
});
