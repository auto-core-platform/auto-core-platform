import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  seedTestTenantMember,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

/** AUT-1168: salutation, title, title suffix and letter greeting on the customer REST API. */
describe('Customer salutation fields (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenantAId: string;
  let tenantBId: string;
  let ownerToken: string;
  let salesToken: string;
  let techToken: string;
  let tokenB: string;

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
    const authService = app.get<AuthService>(AuthService);
    const tenantA = await createTestTenant(basePrisma, 'aut1168a');
    const tenantB = await createTestTenant(basePrisma, 'aut1168b');
    tenantAId = tenantA.tenantId;
    tenantBId = tenantB.tenantId;
    ownerToken = createTestAuthToken(authService, tenantA, { role: 'OWNER' });
    tokenB = createTestAuthToken(authService, tenantB, { role: 'ADMIN' });
    const site = await createTenantAwarePrisma(
      basePrisma,
      tenantAId,
    ).site.findFirstOrThrow({
      where: { tenant_id: tenantAId },
      select: { id: true },
    });
    const memberToken = async (role: 'SALES' | 'TECH') => {
      const uid = `e2e-${role.toLowerCase()}-1168-${Date.now()}`;
      const user = await basePrisma.user.create({
        data: { firebaseUid: uid, email: `${uid}@example.com` },
      });
      await seedTestTenantMember(basePrisma, {
        tenantId: tenantAId,
        userId: user.id,
        role,
      });
      await createTenantAwarePrisma(
        basePrisma,
        tenantAId,
      ).siteMembership.create({
        data: { tenant_id: tenantAId, user_id: user.id, site_id: site.id },
      });
      return createTestAuthToken(authService, tenantA, {
        sub: uid,
        email: user.email ?? undefined,
        role,
      });
    };
    salesToken = await memberToken('SALES');
    techToken = await memberToken('TECH');
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(
      createTenantAwarePrisma(basePrisma, tenantAId),
      tenantAId,
    );
    await cleanupTestTenantGraph(
      createTenantAwarePrisma(basePrisma, tenantBId),
      tenantBId,
    );
    await teardownTestApp(app);
  });

  const http = () => request(app.getHttpServer());

  const createCustomer = async (extra: Record<string, unknown> = {}) => {
    const response = await http()
      .post('/api/customers')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ first_name: 'Max', last_name: 'Muster', ...extra })
      .expect(201);
    return response.body as { id: string } & Record<string, unknown>;
  };

  it('Scenario 4: creates, updates and shows the four fields on the detail', async () => {
    const created = await createCustomer({
      salutation: 'MR',
      title: 'Dr.',
      title_suffix: 'BSc',
      letter_salutation: 'Lieber Max',
    });
    expect(created).toMatchObject({
      salutation: 'MR',
      title: 'Dr.',
      title_suffix: 'BSc',
      letter_salutation: 'Lieber Max',
    });

    await http()
      .patch(`/api/customers/${created.id}`)
      .set('Authorization', `Bearer ${salesToken}`)
      .send({ salutation: 'MS', title: 'Mag.', letter_salutation: '' })
      .expect(200);

    const detail = await http()
      .get(`/api/customers/${created.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(detail.body).toMatchObject({
      salutation: 'MS',
      title: 'Mag.',
      title_suffix: 'BSc',
      letter_salutation: null,
    });
  });

  it.each(['title', 'title_suffix', 'letter_salutation'])(
    'refuses a line break in %s',
    async (field) => {
      await http()
        .post('/api/customers')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          first_name: 'Max',
          last_name: 'Muster',
          [field]: 'Dr.\nMuster',
        })
        .expect(400);
    },
  );

  it('refuses an unknown salutation value', async () => {
    await http()
      .post('/api/customers')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ first_name: 'Max', last_name: 'Muster', salutation: 'KING' })
      .expect(400);
  });

  it('role matrix: roles that edit customers can set the fields; mechanic sessions cannot', async () => {
    const created = await createCustomer();
    for (const token of [ownerToken, salesToken]) {
      await http()
        .patch(`/api/customers/${created.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Dr.' })
        .expect(200);
    }
    await http()
      .patch(`/api/customers/${created.id}`)
      .set('Authorization', `Bearer ${techToken}`)
      .send({ title: 'Prof.' })
      .expect(403);
  });

  it('tenant isolation: another tenant cannot edit or read the fields', async () => {
    const created = await createCustomer({ title: 'Dr.' });
    await http()
      .patch(`/api/customers/${created.id}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ title: 'Prof.' })
      .expect(404);
    await http()
      .get(`/api/customers/${created.id}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);
  });
});
