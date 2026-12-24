import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** AUT-2820: the record shows the GDPR actions to admins only; the API refuses every other role. */
describe('Customer GDPR endpoints role matrix (e2e)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let customerId: string;
  let tenantId: string;
  const bearer: Record<string, string> = {};

  beforeAll(async () => {
    app = await createE2eApp();
    base = app.get(PrismaService);
    const tenant = await createTestTenant(base, 'aut2820');
    tenantId = tenant.tenantId;
    const prisma = createTenantAwarePrisma(base, tenant.tenantId);
    for (const role of ['ADMIN', 'SALES', 'ACCOUNTING', 'TECH'] as const) {
      bearer[role] = await createMemberBearer(
        base,
        app.get(AuthService),
        tenant,
        role,
      );
    }
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        type: 'PRIVATE',
        first_name: 'Anna',
        last_name: 'Alpin',
      },
    });
    customerId = customer.id;
  });

  afterAll(async () => {
    if (!app) return;
    try {
      await cleanupTestTenantGraph(base, tenantId);
    } finally {
      await teardownTestApp(app, base);
    }
  });

  it.each(['SALES', 'ACCOUNTING', 'TECH'])(
    'refuses %s the access report, the export and the erasure with 403',
    async (role) => {
      const server = app.getHttpServer();
      const url = `/api/customers/${customerId}`;
      await request(server)
        .get(`${url}/art15-export`)
        .set('Authorization', bearer[role])
        .expect(403);
      await request(server)
        .get(`${url}/art20-export`)
        .set('Authorization', bearer[role])
        .expect(403);
      await request(server)
        .post(`${url}/erase`)
        .set('Authorization', bearer[role])
        .expect(403);
    },
  );

  it('allows ADMIN the access report, the export and the erasure', async () => {
    const server = app.getHttpServer();
    const url = `/api/customers/${customerId}`;
    await request(server)
      .get(`${url}/art15-export`)
      .set('Authorization', bearer.ADMIN)
      .expect(200);
    await request(server)
      .get(`${url}/art20-export`)
      .set('Authorization', bearer.ADMIN)
      .expect(200);
    await request(server)
      .post(`${url}/erase`)
      .set('Authorization', bearer.ADMIN)
      .expect(201);
  });
});
