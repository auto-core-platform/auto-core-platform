import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { GlobalExceptionFilter } from '../src/common/filters/global-exception.filter.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SystemPrismaService } from '../src/prisma/system-prisma.service.js';
import {
  createTenantAwarePrisma,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { cleanupE2eTenantGraph, teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

/**
 * AUT-3220: one user is a member of tenants A and B. A write that names a tenant other than the active one is
 * refused, and a locked active tenant never moves a write to the other membership. No customer row appears in
 * either tenant.
 */
describe('Tenant context on writes (AUT-3220 e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let systemPrisma: SystemPrismaService;
  let authService: AuthService;
  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;
  let userId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    app.useGlobalFilters(new GlobalExceptionFilter());
    await app.init();
    prisma = app.get(PrismaService);
    systemPrisma = app.get(SystemPrismaService);
    authService = app.get(AuthService);
  });

  beforeEach(async () => {
    tenantA = await createTestTenant(prisma, 'aut3220-a');
    tenantB = await createTestTenant(prisma, 'aut3220-b');
    const user = await systemPrisma.user.findFirstOrThrow({
      where: { firebaseUid: tenantA.firebaseUid },
      select: { id: true },
    });
    userId = user.id;
    await systemPrisma.tenantMember.create({
      data: {
        tenant_id: tenantB.tenantId,
        user_id: userId,
        role: 'ADMIN',
        is_active: true,
      },
    });
  });

  afterEach(async () => {
    await cleanupE2eTenantGraph(prisma, tenantA.tenantId);
    await cleanupE2eTenantGraph(prisma, tenantB.tenantId);
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  const token = () =>
    authService.createTestToken({
      sub: tenantA.firebaseUid,
      email: tenantA.email,
      tenantId: tenantA.tenantId,
      role: 'ADMIN',
    });

  const createCustomer = (headers: Record<string, string> = {}) =>
    request(app.getHttpServer())
      .post('/api/customers')
      .set('Authorization', `Bearer ${token()}`)
      .set(headers)
      .send({
        first_name: 'Petra',
        last_name: 'Pendler',
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
      });

  const countCustomers = (tenantId: string) =>
    createTenantAwarePrisma(prisma, tenantId).customer.count({
      where: { tenant_id: tenantId, last_name: 'Pendler' },
    });

  it('creates the customer in the active tenant when the shown tenant matches', async () => {
    await createCustomer({ 'X-ACP-Tenant-Id': tenantA.tenantId }).expect(201);
    expect(await countCustomers(tenantA.tenantId)).toBe(1);
    expect(await countCustomers(tenantB.tenantId)).toBe(0);
  });

  it('refuses a write that shows tenant B while A is active: 412, no customer in either tenant', async () => {
    const response = await createCustomer({
      'X-ACP-Tenant-Id': tenantB.tenantId,
    }).expect(412);
    expect(response.body.code).toBe('TENANT_CONTEXT_MISMATCH');
    expect(response.body.params.activeTenantId).toBe(tenantA.tenantId);
    expect(await countCustomers(tenantA.tenantId)).toBe(0);
    expect(await countCustomers(tenantB.tenantId)).toBe(0);
  });

  it('refuses a read that shows tenant B while A is active, and names A (AUT-3221)', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/customers/capped-count')
      .set('Authorization', `Bearer ${token()}`)
      .set('X-ACP-Tenant-Id', tenantB.tenantId)
      .expect(412);
    expect(response.body.code).toBe('TENANT_CONTEXT_MISMATCH');
    expect(response.body.params.activeTenantId).toBe(tenantA.tenantId);
  });

  it('after the platform locks the active tenant B, a write creates nothing in tenant A', async () => {
    await systemPrisma.user.update({
      where: { id: userId },
      data: { active_tenant_id: tenantB.tenantId, active_site_id: null },
    });
    await systemPrisma.tenant.update({
      where: { id: tenantB.tenantId },
      data: { is_active: false },
    });

    await createCustomer({ 'X-ACP-Tenant-Id': tenantB.tenantId }).expect(401);
    await createCustomer().expect(401);

    expect(await countCustomers(tenantA.tenantId)).toBe(0);
    expect(await countCustomers(tenantB.tenantId)).toBe(0);
    const stillActive = await systemPrisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { active_tenant_id: true },
    });
    expect(stillActive.active_tenant_id).toBe(tenantB.tenantId);
  });
});
