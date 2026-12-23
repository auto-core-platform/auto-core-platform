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
  runWithTenantContext,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(30000);

/** AUT-2478: 403 (TECH mechanic mode) and customer 404 carry stable codes without internal wording or raw IDs. */
describe('Customer 403/404 error codes (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let adminToken: string;
  let techToken: string;

  beforeAll(async () => {
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();

    const basePrisma = app.get<PrismaService>(PrismaService);
    const auth = app.get<AuthService>(AuthService);
    const tenant = await createTestTenant(basePrisma, 'aut2478');
    tenantId = tenant.tenantId;
    adminToken = createTestAuthToken(auth, tenant);
    const techUser = await basePrisma.user.create({
      data: {
        firebaseUid: `tech-aut2478-${tenantId}`,
        email: `tech-aut2478-${tenantId}@example.com`,
      },
    });
    await runWithTenantContext(tenantId, async () => {
      await seedTestTenantMember(basePrisma, {
        tenantId,
        userId: techUser.id,
        role: 'TECH',
      });
    });
    techToken = createTestAuthToken(auth, tenant, {
      sub: techUser.firebaseUid!,
      email: techUser.email,
      role: 'TECH',
    });
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenantId);
    await teardownTestApp(app);
  });

  it.each(['/api/customers', '/api/bays', '/api/tenant-api-keys'])(
    'answers TECH on %s with 403 FORBIDDEN_PERMISSION and no internal wording',
    async (path) => {
      const res = await request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${techToken}`);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN_PERMISSION');
      expect(JSON.stringify(res.body)).not.toMatch(/MechanicAccessible|@/);
    },
  );

  it('refuses TECH confirming a customer e-mail with 403 and keeps it unconfirmed (AUT-2834)', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/customers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        first_name: 'Petra',
        last_name: 'Pendler',
        email: `petra-${tenantId}@example.com`,
      })
      .expect(201);
    const id = created.body.id as string;

    const res = await request(app.getHttpServer())
      .patch(`/api/customers/${id}`)
      .set('Authorization', `Bearer ${techToken}`)
      .send({ contact_email_ok: true });

    expect(res.status).toBe(403);
    const stored = await prisma.customer.findFirst({
      where: { id },
      select: { contact_email_ok: true },
    });
    expect(stored?.contact_email_ok).toBe(false);
  });

  it('answers an unknown bay with 404 BAY_NOT_FOUND and no requested value', async () => {
    const unknownId = '00000000-0000-4000-8000-000000000998';
    const res = await request(app.getHttpServer())
      .get(`/api/bays/${unknownId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('BAY_NOT_FOUND');
    expect(JSON.stringify(res.body)).not.toContain(unknownId);
  });

  it('answers an unknown customer with 404 CUSTOMER_NOT_FOUND and no requested ID', async () => {
    const unknownId = '00000000-0000-4000-8000-000000000999';
    const res = await request(app.getHttpServer())
      .get(`/api/customers/${unknownId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('CUSTOMER_NOT_FOUND');
    expect(JSON.stringify(res.body)).not.toContain(unknownId);
  });
});
