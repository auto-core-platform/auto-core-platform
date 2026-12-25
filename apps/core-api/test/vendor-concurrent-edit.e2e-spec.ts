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

const OLD_IBAN = 'AT611904300234573201';
const NEW_IBAN = 'DE89370400440532013000';
/** An IBAN change needs a phone confirmation (AUT-3702). */
const CONFIRMED = {
  bankConfirmation: {
    contactName: 'Frau Huber',
    confirmedOn: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10),
  },
};

/** AUT-3701: two people edit the same vendor file. */
describe('Vendor concurrent edits (AUT-3701 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let other: Awaited<ReturnType<typeof createTestTenant>>;
  let accounting: string;
  let parts: string;
  /** A second person with the right to change bank data. */
  let admin: string;
  let foreign: string;
  let vendorId: string;

  const put = (auth: string, payload: Record<string, unknown>) =>
    request(app.getHttpServer())
      .put(`/api/vendors/${vendorId}`)
      .set('Authorization', auth)
      .send(payload);
  const stored = () =>
    prisma.vendor.findFirstOrThrow({ where: { id: vendorId } });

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
    tenant = await createTestTenant(basePrisma, 'aut3701');
    other = await createTestTenant(basePrisma, 'aut3701-other');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    accounting = await createMemberBearer(
      basePrisma,
      authService,
      tenant,
      'ACCOUNTING',
    );
    parts = await createMemberBearer(basePrisma, authService, tenant, 'SALES');
    admin = await createMemberBearer(basePrisma, authService, tenant, 'ADMIN');
    foreign = `Bearer ${createTestAuthToken(authService, other)}`;
  });

  beforeEach(async () => {
    vendorId = (
      await prisma.vendor.create({
        data: {
          tenant_id: tenant.tenantId,
          name: 'Shared Vendor',
          iban: OLD_IBAN,
          address_city: 'Wien',
        },
      })
    ).id;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await cleanupTestTenantGraph(
      createTenantAwarePrisma(basePrisma, other.tenantId),
      other.tenantId,
    );
    await teardownTestApp(app);
  });

  it('WHEN only the BIC is saved after the IBAN changed THEN the new IBAN stays', async () => {
    await put(accounting, {
      iban: NEW_IBAN,
      expected: { iban: OLD_IBAN },
      ...CONFIRMED,
    }).expect(200);

    await put(admin, { bic: 'BKAUATWW', expected: { bic: null } }).expect(200);

    expect(await stored()).toMatchObject({
      iban: NEW_IBAN,
      bic: 'BKAUATWW',
    });
  });

  it('WHEN the same field changed meanwhile THEN 409 names the actor and nothing is written', async () => {
    await put(accounting, {
      iban: NEW_IBAN,
      expected: { iban: OLD_IBAN },
      ...CONFIRMED,
    }).expect(200);

    const res = await put(admin, {
      iban: 'GB82WEST12345698765432',
      bic: 'BKAUATWW',
      expected: { iban: OLD_IBAN, bic: null },
    }).expect(409);

    expect(res.body).toMatchObject({
      code: 'VENDOR_CHANGED_CONFLICT',
      fields: 'iban',
      changedBy: expect.stringContaining('@'),
    });
    expect(await stored()).toMatchObject({ iban: NEW_IBAN, bic: null });
  });

  it('WHEN two people each add a contact THEN the second gets the conflict and the first contact stays', async () => {
    const before = { contacts: [] };
    await put(accounting, {
      contacts: [{ name: 'First' }],
      expected: before,
    }).expect(200);

    const res = await put(parts, {
      contacts: [{ name: 'Second' }],
      expected: before,
    }).expect(409);

    expect(res.body).toMatchObject({ fields: 'contacts' });
    expect((await stored()).contacts).toEqual([
      expect.objectContaining({ name: 'First' }),
    ]);
  });

  it('WHEN two saves of the same field race THEN exactly one wins', async () => {
    const save = (auth: string, city: string) =>
      put(auth, { addressCity: city, expected: { addressCity: 'Wien' } });

    const results = await Promise.all([
      save(accounting, 'Graz'),
      save(parts, 'Linz'),
    ]);

    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    const winner = results.find((res) => res.status === 200)!;
    expect((await stored()).address_city).toBe(
      (winner.body as { address_city: string }).address_city,
    );
  });

  it('WHEN another tenant sends a guarded save THEN 404 and nothing changes', async () => {
    await put(foreign, {
      iban: NEW_IBAN,
      expected: { iban: OLD_IBAN },
    }).expect(404);

    expect((await stored()).iban).toBe(OLD_IBAN);
  });
});
