import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { listImportEntityTypes } from '../src/import/import-entity-type.registry.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type MemberRole = 'SALES' | 'ACCOUNTING' | 'TECH';

describe('import template and entity-type routes (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let adminAuthHeader: string;
  const memberHeaders = {} as Record<MemberRole, string>;

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const auth = app.get(AuthService);
    tenant = await createTestTenant(basePrisma, 'import-entity-types');
    adminAuthHeader = `Bearer ${createTestAuthToken(auth, tenant)}`;
    for (const role of ['SALES', 'ACCOUNTING', 'TECH'] as const) {
      const email = `e2e-${role.toLowerCase()}-${tenant.tenantId}@example.com`;
      const firebaseUid = `e2e-${role.toLowerCase()}-${tenant.tenantId}`;
      await basePrisma.user.create({
        data: {
          firebaseUid,
          email,
          active_tenant_id: tenant.tenantId,
          memberships: {
            create: { tenant_id: tenant.tenantId, role, is_active: true },
          },
        },
        select: { id: true },
      });
      memberHeaders[role] = `Bearer ${createTestAuthToken(auth, {
        tenantId: tenant.tenantId,
        firebaseUid,
        email,
        role,
      })}`;
    }
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  it('returns the registry to tenant admins', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/imports/entity-types')
      .set('Authorization', adminAuthHeader)
      .expect(200);

    expect(response.body).toEqual({ data: listImportEntityTypes() });
  });

  it.each([
    '/api/imports/entity-types',
    '/api/imports/templates/CUSTOMER',
    '/api/imports/templates/CUSTOMER/csv',
  ])(
    'answers 200 for ADMIN and SALES (import.template.read) on %s',
    async (path) => {
      await request(app.getHttpServer())
        .get(path)
        .set('Authorization', adminAuthHeader)
        .expect(200);
      await request(app.getHttpServer())
        .get(path)
        .set('Authorization', memberHeaders.SALES)
        .expect(200);
    },
  );

  it.each([
    '/api/imports/entity-types',
    '/api/imports/templates/CUSTOMER',
    '/api/imports/templates/CUSTOMER/csv',
  ])('answers 403 for ACCOUNTING and TECH on %s', async (path) => {
    for (const role of ['ACCOUNTING', 'TECH'] as const) {
      await request(app.getHttpServer())
        .get(path)
        .set('Authorization', memberHeaders[role])
        .expect(403);
    }
  });
});
