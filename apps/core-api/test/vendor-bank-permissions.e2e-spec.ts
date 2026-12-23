import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { TenantMemberRole } from '@prisma/client';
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

const IBAN = 'AT611904300234573201';
const IBAN_MASKED = 'AT61************3201';

/** AUT-1828: vendor bank details and their change history by role. */
describe('Vendor bank details permissions (AUT-1828 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let vendorId: string;
  const bearers = {} as Record<
    'OWNER' | 'ADMIN' | 'SALES' | 'ACCOUNTING' | 'TECH',
    string
  >;

  const history = (auth: string) =>
    request(app.getHttpServer())
      .get(`/api/vendors/${vendorId}/bank-history`)
      .set('Authorization', auth);
  const putBank = (auth: string, payload: Record<string, unknown>) =>
    request(app.getHttpServer())
      .put(`/api/vendors/${vendorId}`)
      .set('Authorization', auth)
      .send(payload);

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    basePrisma = app.get(PrismaService);
    const authService = app.get(AuthService);
    tenant = await createTestTenant(basePrisma, 'aut1828');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    bearers.OWNER = `Bearer ${createTestAuthToken(authService, tenant)}`;
    for (const role of [
      'ADMIN',
      'SALES',
      'ACCOUNTING',
      'TECH',
    ] as TenantMemberRole[]) {
      bearers[role as 'ADMIN' | 'SALES' | 'ACCOUNTING' | 'TECH'] =
        await createMemberBearer(basePrisma, authService, tenant, role);
    }
    vendorId = (
      await prisma.vendor.create({
        data: {
          tenant_id: tenant.tenantId,
          name: 'Bank Vendor',
          email: `bank-vendor-${Date.now()}@example.com`,
          account_number: 'BANK1',
        },
      })
    ).id;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app);
  });

  it('refuses TECH the bank history with 403', async () => {
    await history(bearers.TECH).expect(403);
  });

  it('lets ACCOUNTING check for duplicates and create a vendor (AUT-3257)', async () => {
    await request(app.getHttpServer())
      .get('/api/vendors/duplicates?name=Vermieter')
      .set('Authorization', bearers.ACCOUNTING)
      .expect(200);
    const created = await request(app.getHttpServer())
      .post('/api/vendors')
      .set('Authorization', bearers.ACCOUNTING)
      .send({ name: 'Vermieter' })
      .expect(201);
    expect(created.body.name).toBe('Vermieter');
  });

  it('refuses TECH to create a vendor with 403 (AUT-3257)', async () => {
    await request(app.getHttpServer())
      .post('/api/vendors')
      .set('Authorization', bearers.TECH)
      .send({ name: 'Nope' })
      .expect(403);
  });

  it('refuses ACCOUNTING to delete a vendor with 403', async () => {
    await request(app.getHttpServer())
      .delete(`/api/vendors/${vendorId}`)
      .set('Authorization', bearers.ACCOUNTING)
      .expect(403);
  });

  it('refuses TECH to change the IBAN and leaves it untouched', async () => {
    await putBank(bearers.TECH, { iban: IBAN }).expect(403);
    const stored = await prisma.vendor.findFirstOrThrow({
      where: { id: vendorId },
    });
    expect(stored.iban).toBeNull();
  });

  it('rejects an invalid IBAN with the field issue code', async () => {
    const res = await putBank(bearers.OWNER, {
      iban: 'AT611904300234573202',
    }).expect(400);
    expect(res.body).toMatchObject({
      code: 'VENDOR_VALIDATION_FAILED',
      field_issues: [{ field: 'iban', code: 'VENDOR_IBAN_INVALID' }],
    });
  });

  describe.each(['OWNER', 'ADMIN', 'SALES', 'ACCOUNTING'] as const)(
    'role %s',
    (role) => {
      it('stores a normalized IBAN and lists the masked change with the actor', async () => {
        const auth = bearers[role];
        const updated = await putBank(auth, {
          iban: 'at61 1904 3002 3457 3201',
          bic: 'bkauatww',
        }).expect(200);
        expect(updated.body).toMatchObject({ iban: IBAN, bic: 'BKAUATWW' });

        const res = await history(auth).expect(200);
        const entry = (
          res.body as Array<{
            field: string;
            newValue: string | null;
            actorEmail: string | null;
          }>
        ).find((row) => row.field === 'iban' && row.newValue === IBAN_MASKED);
        expect(entry).toBeDefined();
        expect(entry?.actorEmail).toEqual(expect.any(String));
        expect(JSON.stringify(res.body)).not.toContain(IBAN);

        await putBank(auth, { iban: null, bic: null }).expect(200);
      });
    },
  );

  it('answers 404 for the history of a vendor of no tenant', async () => {
    await request(app.getHttpServer())
      .get('/api/vendors/00000000-0000-0000-0000-000000000000/bank-history')
      .set('Authorization', bearers.OWNER)
      .expect(404);
  });
});
