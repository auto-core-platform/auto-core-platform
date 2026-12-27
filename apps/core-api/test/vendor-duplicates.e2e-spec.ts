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

const IBAN = 'AT611904300234573201';

/** AUT-3707: look-alike vendors by name, VAT ID and IBAN, tenant-scoped. */
describe('Vendor duplicates (AUT-3707 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let other: Awaited<ReturnType<typeof createTestTenant>>;
  let vendorId: string;
  let owner: string;
  let tech: string;

  const check = (auth: string, body: Record<string, string>) =>
    request(app.getHttpServer())
      .post('/api/vendors/duplicates')
      .set('Authorization', auth)
      .send(body);

  const reasons = async (body: Record<string, string>) => {
    const res = await check(owner, body).expect(200);
    return (res.body as { id: string; matchedOn: string[] }[]).map(
      ({ id, matchedOn }) => ({ id, matchedOn }),
    );
  };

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
    tenant = await createTestTenant(basePrisma, 'aut3707');
    other = await createTestTenant(basePrisma, 'aut3707b');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    owner = `Bearer ${createTestAuthToken(authService, tenant)}`;
    tech = await createMemberBearer(basePrisma, authService, tenant, 'TECH');
    const data = {
      name: 'Teile Müller GmbH',
      vat_id: 'ATU12345678',
      iban: IBAN,
      is_active: false,
    };
    vendorId = (
      await prisma.vendor.create({
        data: { ...data, tenant_id: tenant.tenantId },
      })
    ).id;
    await createTenantAwarePrisma(basePrisma, other.tenantId).vendor.create({
      data: { ...data, tenant_id: other.tenantId },
    });
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await cleanupTestTenantGraph(
      createTenantAwarePrisma(basePrisma, other.tenantId),
      other.tenantId,
    );
    await teardownTestApp(app);
  });

  it.each([
    ['Teile Mueller'],
    ['Teile Muller'],
    ['Müller Teile'],
    ['Teile Müller'],
  ])('reports %s as a similar name, inactive vendors too', async (name) => {
    expect(await reasons({ name })).toEqual([
      { id: vendorId, matchedOn: ['similarName'] },
    ]);
  });

  it('reports the same VAT ID and IBAN of the own tenant only', async () => {
    expect(await reasons({ vatId: 'atu 1234 5678' })).toEqual([
      { id: vendorId, matchedOn: ['vatId'] },
    ]);
    expect(await reasons({ iban: 'at61 1904 3002 3457 3201' })).toEqual([
      { id: vendorId, matchedOn: ['iban'] },
    ]);
  });

  it('reports nothing for another name or the excluded vendor itself', async () => {
    expect(await reasons({ name: 'Teile Maier' })).toEqual([]);
    expect(await reasons({ iban: IBAN, excludeId: vendorId })).toEqual([]);
    expect(await reasons({})).toEqual([]);
  });

  it('refuses TECH with 403', async () => {
    await check(tech, { iban: IBAN }).expect(403);
  });
});
