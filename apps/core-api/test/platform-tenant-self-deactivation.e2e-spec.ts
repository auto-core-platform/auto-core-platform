import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestUsers,
  createTestAuthToken,
  createTestPlatformAdmin,
  createTestTenant,
  seedTestTenantMember,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './helpers/firebase-auth-e2e-mocks.js';
import { cleanupE2eTenantGraph, teardownTestApp } from './test-lifecycle.js';

describe('PATCH /api/platform/tenants/:id self-deactivation (AUT-1504)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let authService: AuthService;
  let tenant: TestTenantResult;
  let otherTenant: TestTenantResult;
  let superAdminUserId: string;
  let superAdminToken: string;

  beforeAll(async () => {
    stubFirebaseAdminAuthForCustomClaimsE2e();
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    authService = app.get(AuthService);
  });

  beforeEach(async () => {
    tenant = await createTestTenant(prisma, 'self-deact');
    otherTenant = await createTestTenant(prisma, 'self-deact-other');
    const admin = await createTestPlatformAdmin(prisma);
    superAdminUserId = admin.userId;
    await seedTestTenantMember(prisma, {
      tenantId: tenant.tenantId,
      userId: admin.userId,
      role: 'ADMIN',
    });
    superAdminToken = authService.createTestToken({
      sub: admin.firebaseUid,
      email: admin.email,
      tenantId: tenant.tenantId,
      role: 'ADMIN',
    });
  });

  afterEach(async () => {
    await cleanupTestUsers(prisma, [superAdminUserId]);
    await cleanupE2eTenantGraph(prisma, tenant.tenantId);
    await cleanupE2eTenantGraph(prisma, otherTenant.tenantId);
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  it('rejects deactivating the caller’s active tenant with a 409 code', async () => {
    const response = await request(app.getHttpServer())
      .patch(`/api/platform/tenants/${tenant.tenantId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ isActive: false })
      .expect(409);

    expect((response.body as { code: string }).code).toBe(
      'PLATFORM_TENANT_SELF_DEACTIVATION_FORBIDDEN',
    );
    const row = await prisma.tenant.findUniqueOrThrow({
      where: { id: tenant.tenantId },
    });
    expect(row.is_active).toBe(true);
  });

  it('lets the same caller deactivate another tenant', async () => {
    await request(app.getHttpServer())
      .patch(`/api/platform/tenants/${otherTenant.tenantId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ isActive: false })
      .expect(200);
  });

  it('returns 403 for a tenant ADMIN without a platform admin row', async () => {
    const adminToken = createTestAuthToken(authService, tenant);

    await request(app.getHttpServer())
      .patch(`/api/platform/tenants/${otherTenant.tenantId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false })
      .expect(403);
  });

  it('serves the platform session and reactivation after the own tenant became inactive', async () => {
    await prisma.tenant.update({
      where: { id: tenant.tenantId },
      data: { is_active: false },
    });

    const session = await request(app.getHttpServer())
      .get('/api/platform/session')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(200);
    expect((session.body as { platformRole: string }).platformRole).toBe(
      'SUPER_ADMIN',
    );

    await request(app.getHttpServer())
      .patch(`/api/platform/tenants/${tenant.tenantId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ isActive: true })
      .expect(200);
    const row = await prisma.tenant.findUniqueOrThrow({
      where: { id: tenant.tenantId },
    });
    expect(row.is_active).toBe(true);
  });

  it('returns 403 on the tenant list with sort params for a tenant ADMIN without a platform admin row', async () => {
    const adminToken = createTestAuthToken(authService, tenant);

    await request(app.getHttpServer())
      .get('/api/platform/tenants?sortField=name&sortDirection=desc')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(403);
  });

  it('serves the tenant list sorted by name in both directions', async () => {
    const fetchNames = async (direction: 'asc' | 'desc') => {
      const response = await request(app.getHttpServer())
        .get(`/api/platform/tenants?sortField=name&sortDirection=${direction}&includeInactive=true&limit=100`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .expect(200);
      return (response.body.data as { name: string }[]).map((row) => row.name);
    };

    const [asc, desc] = [await fetchNames('asc'), await fetchNames('desc')];

    // Collation-neutral: no JS locale rules, only that the two directions mirror each other.
    expect(asc.length).toBeGreaterThanOrEqual(2);
    if (asc.length < 100) expect(desc).toEqual([...asc].reverse());
  });

  it('returns 403 on the platform session for a tenant ADMIN without a platform admin row', async () => {
    const adminToken = createTestAuthToken(authService, tenant);

    await request(app.getHttpServer())
      .get('/api/platform/session')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(403);
  });
});
