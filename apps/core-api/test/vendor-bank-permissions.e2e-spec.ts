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

/** Calendar day relative to now; two days off stays on the right side of the Vienna/UTC boundary. */
const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const CALL_DAY = day(-2);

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
      .post('/api/vendors/duplicates')
      .set('Authorization', bearers.ACCOUNTING)
      .send({ name: 'Vermieter' })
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

  const CONFIRMATION = { contactName: 'Frau Huber', confirmedOn: CALL_DAY };
  const OTHER_IBAN = 'DE89370400440532013000';
  const storedIban = async () =>
    (await prisma.vendor.findFirstOrThrow({ where: { id: vendorId } })).iban;

  describe.each(['OWNER', 'ADMIN', 'ACCOUNTING'] as const)(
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
            actorEmail: string | null;
            changes: { field: string; newValue: string | null }[];
          }>
        ).find((row) =>
          row.changes.some(
            (change) =>
              change.field === 'iban' && change.newValue === IBAN_MASKED,
          ),
        );
        expect(entry).toBeDefined();
        expect(entry?.actorEmail).toEqual(expect.any(String));
        expect(JSON.stringify(res.body)).not.toContain(IBAN);

        await putBank(auth, {
          iban: null,
          bic: null,
          bankConfirmation: CONFIRMATION,
        }).expect(200);
      });
    },
  );

  describe('AUT-3702', () => {
    beforeAll(async () => {
      await putBank(bearers.OWNER, { iban: IBAN, bic: 'BKAUATWW' }).expect(200);
    });

    it('refuses SALES to change or clear bank details with 403', async () => {
      for (const payload of [
        { iban: OTHER_IBAN, bankConfirmation: CONFIRMATION },
        { iban: null, bankConfirmation: CONFIRMATION },
        { bic: null },
        // A wrong and a right guess answer alike: no 409 that would confirm the value.
        { iban: OTHER_IBAN, expected: { iban: OTHER_IBAN } },
        { iban: OTHER_IBAN, expected: { iban: IBAN } },
      ]) {
        await putBank(bearers.SALES, payload).expect(403);
      }
      await request(app.getHttpServer())
        .post('/api/vendors')
        .set('Authorization', bearers.SALES)
        .send({ name: 'Sales IBAN', iban: IBAN })
        .expect(403);
      expect(await storedIban()).toBe(IBAN);
    });

    it('lets SALES edit other vendor data and answers masked', async () => {
      const res = await putBank(bearers.SALES, { name: 'Bank Vendor' }).expect(
        200,
      );
      expect(res.body).toMatchObject({ iban: IBAN_MASKED, bic: 'BKAU****' });
    });

    it('masks the IBAN for SALES in record and both lists, not for ACCOUNTING', async () => {
      for (const path of [
        `/api/vendors/${vendorId}`,
        '/api/vendors',
        '/api/vendors?search=Bank',
      ]) {
        const sales = await request(app.getHttpServer())
          .get(path)
          .set('Authorization', bearers.SALES)
          .expect(200);
        expect(JSON.stringify(sales.body)).toContain(IBAN_MASKED);
        expect(JSON.stringify(sales.body)).not.toContain(IBAN);
        const accounting = await request(app.getHttpServer())
          .get(path)
          .set('Authorization', bearers.ACCOUNTING)
          .expect(200);
        expect(JSON.stringify(accounting.body)).toContain(IBAN);
      }
    });

    it('requires the phone confirmation to replace or clear a stored IBAN', async () => {
      for (const payload of [
        { iban: OTHER_IBAN },
        { iban: null },
        {
          iban: OTHER_IBAN,
          bankConfirmation: { contactName: ' ', confirmedOn: CALL_DAY },
        },
        {
          iban: OTHER_IBAN,
          bankConfirmation: { contactName: 'X', confirmedOn: day(2) },
        },
      ]) {
        const res = await putBank(bearers.ACCOUNTING, payload).expect(400);
        expect(res.body).toMatchObject({
          code: 'VENDOR_BANK_CONFIRMATION_REQUIRED',
        });
      }
      expect(await storedIban()).toBe(IBAN);
    });

    it('records the confirmation in the bank history', async () => {
      await putBank(bearers.ACCOUNTING, {
        iban: OTHER_IBAN,
        bankConfirmation: CONFIRMATION,
      }).expect(200);
      const res = await history(bearers.ACCOUNTING).expect(200);
      const newest = (res.body as { changes: { field: string }[] }[])[0];
      expect(newest.changes.map((change) => change.field)).toContain('iban');
      expect(newest).toMatchObject({ confirmation: CONFIRMATION });
      const stored = await prisma.vendorBankConfirmation.findMany({
        where: { tenant_id: tenant.tenantId, contact_name: 'Frau Huber' },
      });
      expect(stored.length).toBeGreaterThan(0);
    });
  });

  it('answers 404 for the history of a vendor of no tenant', async () => {
    await request(app.getHttpServer())
      .get('/api/vendors/00000000-0000-0000-0000-000000000000/bank-history')
      .set('Authorization', bearers.OWNER)
      .expect(404);
  });
});
