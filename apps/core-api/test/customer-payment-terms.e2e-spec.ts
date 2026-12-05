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
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

/** AUT-1170: customer-specific payment terms are editable, validated and tenant-scoped. */
describe('Customer payment terms (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let tenantAId: string;
  let tenantBId: string;
  let tokenA: string;
  let tokenB: string;
  let salesBearerA: string;
  let tenantA: Awaited<ReturnType<typeof createTestTenant>>;
  let authService: AuthService;

  beforeAll(async () => {
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();

    basePrisma = app.get<PrismaService>(PrismaService);
    authService = app.get<AuthService>(AuthService);
    tenantA = await createTestTenant(basePrisma, 'aut1170a');
    const tenantB = await createTestTenant(basePrisma, 'aut1170b');
    tenantAId = tenantA.tenantId;
    tenantBId = tenantB.tenantId;
    tokenA = createTestAuthToken(authService, tenantA);
    tokenB = createTestAuthToken(authService, tenantB);
    salesBearerA = await createMemberBearer(
      basePrisma,
      authService,
      tenantA,
      'SALES',
    );
    prismaA = createTenantAwarePrisma(basePrisma, tenantAId);
    prismaB = createTenantAwarePrisma(basePrisma, tenantBId);
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prismaA, tenantAId);
    await cleanupTestTenantGraph(prismaB, tenantBId);
    await teardownTestApp(app);
  });

  const create = (token: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post('/api/customers')
      .set('Authorization', `Bearer ${token}`)
      .send({ first_name: 'Pay', last_name: 'Terms', ...body });

  const patch = (auth: string, id: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .patch(`/api/customers/${id}`)
      .set('Authorization', auth)
      .send(body);

  it('persists terms on create and update, and clears them with null', async () => {
    const created = await create(tokenA, {
      payment_terms_days: 14,
      payment_terms_text: ' Netto 14 Tage ',
    }).expect(201);
    expect(created.body).toMatchObject({
      payment_terms_days: 14,
      payment_terms_text: 'Netto 14 Tage',
    });
    const id = created.body.id as string;

    const zero = await patch(`Bearer ${tokenA}`, id, {
      payment_terms_days: 0,
    }).expect(200);
    expect(zero.body.payment_terms_days).toBe(0);

    const cleared = await patch(`Bearer ${tokenA}`, id, {
      payment_terms_days: null,
      payment_terms_text: null,
    }).expect(200);
    expect(cleared.body).toMatchObject({
      payment_terms_days: null,
      payment_terms_text: null,
    });
  });

  it.each([
    ['negative', { payment_terms_days: -1 }, 'payment_terms_days'],
    ['non-integer', { payment_terms_days: 1.5 }, 'payment_terms_days'],
    ['too large', { payment_terms_days: 366 }, 'payment_terms_days'],
  ])('rejects %s days with a field error', async (_name, body, field) => {
    const created = await create(tokenA, {}).expect(201);
    const response = await patch(
      `Bearer ${tokenA}`,
      created.body.id as string,
      body,
    ).expect(400);
    expect(JSON.stringify(response.body)).toContain(field);
    await create(tokenA, body).expect(400);
  });

  it('lets a SALES member edit the terms like any other customer field', async () => {
    const created = await create(tokenA, {}).expect(201);
    const response = await patch(salesBearerA, created.body.id as string, {
      payment_terms_days: 7,
    });
    expect(response.status).toBe(200);
    expect(response.body.payment_terms_days).toBe(7);
  });

  // CustomerController has no PermissionGuard yet: only mechanic-mode (TECH) sessions are refused on PATCH.
  it.each(['TECH'] as const)(
    'refuses %s editing the terms with 403 and keeps the stored value',
    async (role) => {
      const created = await create(tokenA, { payment_terms_days: 21 }).expect(
        201,
      );
      const id = created.body.id as string;
      const bearer = await createMemberBearer(
        basePrisma,
        authService,
        tenantA,
        role,
      );
      await patch(bearer, id, { payment_terms_days: 7 }).expect(403);
      const stored = await prismaA.customer.findFirst({
        where: { id, tenant_id: tenantAId },
        select: { payment_terms_days: true },
      });
      expect(stored?.payment_terms_days).toBe(21);
    },
  );

  it('never exposes or edits the terms of another tenant customer', async () => {
    const created = await create(tokenA, { payment_terms_days: 21 }).expect(
      201,
    );
    const id = created.body.id as string;

    await request(app.getHttpServer())
      .get(`/api/customers/${id}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);
    await patch(`Bearer ${tokenB}`, id, { payment_terms_days: 1 }).expect(404);

    const stored = await prismaA.customer.findFirst({
      where: { id, tenant_id: tenantAId },
      select: { payment_terms_days: true },
    });
    expect(stored?.payment_terms_days).toBe(21);
  });
});
