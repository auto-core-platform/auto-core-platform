import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { addOneCalendarMonth } from '../src/custom-fields/custom-fields-gdpr.service.js';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const SUFFIX = Date.now().toString(36);
const LAST_NAME = `Erasure${SUFFIX}`;
const NEW_LAST_NAME = `Neuname${SUFFIX}`;
const EMAIL = `erasure-${SUFFIX}@example.com`;
const NEW_EMAIL = `erasure-new-${SUFFIX}@example.com`;
const PHONE = '+43 660 7654321';
const STREET = `Erasuregasse ${SUFFIX}`;
const NON_ADMIN_ROLES = ['SALES', 'ACCOUNTING', 'TECH'] as const;
const PERSONAL_VALUES = [
  LAST_NAME,
  NEW_LAST_NAME,
  EMAIL,
  NEW_EMAIL,
  PHONE,
  STREET,
];

describe('Customer erasure leaves no personal data in the audit log (AUT-2665, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenantId: string;
  let prismaT: PrismaService;
  let ownerToken: string;
  const memberTokens: Record<string, string> = {};
  let authServiceRef: AuthService;
  let tenantRef: Awaited<ReturnType<typeof createTestTenant>>;
  let customerId: string;

  const auditRows = () =>
    prismaT.auditLog.findMany({
      where: {
        tenant_id: tenantId,
        entity_type: 'Customer',
        entity_id: customerId,
      },
    });

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();

    basePrisma = app.get<PrismaService>(PrismaService);
    const authService = app.get<AuthService>(AuthService);
    authServiceRef = authService;
    const tenant = await createTestTenant(basePrisma, 'aut2665');
    tenantRef = tenant;
    tenantId = tenant.tenantId;
    prismaT = createTenantAwarePrisma(basePrisma, tenantId);
    ownerToken = createTestAuthToken(authService, tenant, { role: 'OWNER' });

    for (const role of NON_ADMIN_ROLES) {
      const user = await basePrisma.user.create({
        data: {
          firebaseUid: `e2e-2665-${role}-${SUFFIX}`,
          email: `${role.toLowerCase()}-2665-${SUFFIX}@example.com`,
        },
      });
      await seedTestTenantMember(basePrisma, {
        tenantId,
        userId: user.id,
        role,
      });
      memberTokens[role] = createTestAuthToken(authServiceRef, tenantRef, {
        sub: user.firebaseUid ?? undefined,
        email: user.email ?? undefined,
        role,
      });
    }

    const created = await request(app.getHttpServer())
      .post('/api/customers')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        type: 'PRIVATE',
        first_name: 'Erika',
        last_name: LAST_NAME,
        email: EMAIL,
        phone: PHONE,
        address_street: STREET,
      })
      .expect(201);
    customerId = created.body.id;

    await request(app.getHttpServer())
      .patch(`/api/customers/${customerId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ last_name: NEW_LAST_NAME, email: NEW_EMAIL })
      .expect(200);
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app);
  });

  it('Scenario 2: a normal PATCH writes field names with a marker, never a personal value', async () => {
    const rows = await auditRows();
    expect(rows.map((row) => row.action)).toEqual(
      expect.arrayContaining(['UPDATE']),
    );
    const serialized = JSON.stringify(rows);
    for (const value of PERSONAL_VALUES) {
      expect(serialized).not.toContain(value);
    }
    const update = rows.find((row) => row.action === 'UPDATE')!;
    expect(update.changed_fields).toEqual(
      expect.arrayContaining(['email', 'last_name']),
    );
    expect(update.entity_label).toBeNull();
  });

  it.each(NON_ADMIN_ROLES)(
    'role matrix: %s gets 403 on every erasure endpoint of a live customer and writes no audit row',
    async (role) => {
      const before = (await auditRows()).length;
      const server = app.getHttpServer();
      const path = `/api/customers/${customerId}`;
      // Each request is built right before it is sent: supertest closes the server after every answer.
      for (const call of [
        () => request(server).get(`${path}/erasure-status`),
        () => request(server).post(`${path}/erase-request`).send({}),
        () => request(server).post(`${path}/erasure-response-complete`),
        () => request(server).post(`${path}/erase`),
      ]) {
        await call()
          .set('Authorization', `Bearer ${memberTokens[role]}`)
          .expect(403);
      }
      expect(await auditRows()).toHaveLength(before);
    },
  );

  it('AUT-2819: a recorded request has to be answered before the erasure', async () => {
    const server = app.getHttpServer();
    const auth = `Bearer ${ownerToken}`;
    const { body: created } = await request(server)
      .post('/api/customers')
      .set('Authorization', auth)
      .send({ type: 'PRIVATE', first_name: 'Paul', last_name: 'Frist' })
      .expect(201);
    const path = `/api/customers/${created.id}`;
    // Relative to now: a day in the past in Vienna, and the month rule of the service.
    const receivedOn = viennaToday(new Date(Date.now() - 3 * 86_400_000));
    const requestedAt = `${receivedOn}T12:00:00.000Z`;
    const dueAt = addOneCalendarMonth(new Date(requestedAt)).toISOString();

    await request(server)
      .post(`${path}/erase-request`)
      .set('Authorization', auth)
      .send({ receivedOn })
      .expect(200);

    const { body: status } = await request(server)
      .get(`${path}/erasure-status`)
      .set('Authorization', auth)
      .expect(200);
    expect(status.erasureRequestedAt).toBe(requestedAt);
    expect(status.erasureResponseDueAt).toBe(dueAt);

    // The erasure columns stay behind the status endpoint.
    const { body: customer } = await request(server)
      .get(path)
      .set('Authorization', auth)
      .expect(200);
    expect(customer.last_name).toBe('Frist');
    expect(customer).not.toHaveProperty('erasure_requested_at');
    expect(customer).not.toHaveProperty('erasure_requested_by_user_id');

    const audit = await prismaT.auditLog.findMany({
      where: { tenant_id: tenantId, entity_id: created.id, action: 'UPDATE' },
    });
    expect(JSON.stringify(audit)).toContain(dueAt);

    const refused = await request(server)
      .post(`${path}/erase`)
      .set('Authorization', auth)
      .expect(409);
    expect(refused.body.code).toBe('CUSTOMER_ERASURE_REPLY_PENDING');

    await request(server)
      .post(`${path}/erasure-response-complete`)
      .set('Authorization', auth)
      .expect(200);
    await request(server)
      .post(`${path}/erase`)
      .set('Authorization', auth)
      .expect(201);
  });

  describe('after the erasure', () => {
    let rowCountAfterFirstErase: number;

    beforeAll(async () => {
      await request(app.getHttpServer())
        .post(`/api/customers/${customerId}/erase`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(201);
      rowCountAfterFirstErase = (await auditRows()).length;
    });

    it('Scenario 1 & anti-criterion 1: no audit row holds a personal value (API and DB row)', async () => {
      const dbRows = JSON.stringify(await auditRows());
      for (const value of PERSONAL_VALUES) {
        expect(dbRows).not.toContain(value);
      }
      const erasure = (await auditRows()).find(
        (row) => row.source === 'GDPR_ERASURE',
      )!;
      expect(erasure.entity_label).toBeNull();
      expect(erasure.before).toBeNull();
      expect(erasure.redacted_fields).toEqual(
        expect.arrayContaining([
          'email',
          'last_name',
          'phone',
          'address_street',
        ]),
      );

      const api = await request(app.getHttpServer())
        .get('/api/audit-logs')
        .query({ entityType: 'Customer', entityId: customerId, limit: 100 })
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
      const apiText = JSON.stringify(api.body);
      for (const value of PERSONAL_VALUES) {
        expect(apiText).not.toContain(value);
      }
    });

    it.each([
      ['last name', LAST_NAME],
      ['previous last name', NEW_LAST_NAME],
      ['email', EMAIL],
      ['phone', PHONE],
    ])(
      'Scenario 3: audit search by the old %s finds nothing of the erased customer',
      async (_label, term) => {
        const res = await request(app.getHttpServer())
          .get('/api/audit-logs')
          .query({ search: term })
          .set('Authorization', `Bearer ${ownerToken}`)
          .expect(200);
        expect(
          res.body.data.filter(
            (row: { entityId: string }) => row.entityId === customerId,
          ),
        ).toEqual([]);
      },
    );

    it('Scenario 4: the customer history shows no old personal data', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/customers/${customerId}/activity`)
        .query({ types: 'audit' })
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
      expect(res.body.data.length).toBeGreaterThan(0);
      const text = JSON.stringify(res.body);
      for (const value of PERSONAL_VALUES) {
        expect(text).not.toContain(value);
      }
    });

    it('Scenario 5 & anti-criterion 2: a second erase answers 200 and writes no row', async () => {
      const second = await request(app.getHttpServer())
        .post(`/api/customers/${customerId}/erase`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
      expect(second.body).toMatchObject({
        id: customerId,
        already_erased: true,
      });
      expect(await auditRows()).toHaveLength(rowCountAfterFirstErase);
      expect(
        (await auditRows()).filter((row) => row.source === 'GDPR_ERASURE'),
      ).toHaveLength(1);
    });

    it.each(NON_ADMIN_ROLES)(
      'role matrix: %s gets 403 on a repeated erase and writes no audit row',
      async (role) => {
        await request(app.getHttpServer())
          .post(`/api/customers/${customerId}/erase`)
          .set('Authorization', `Bearer ${memberTokens[role]}`)
          .expect(403);
        expect(await auditRows()).toHaveLength(rowCountAfterFirstErase);
      },
    );

    it('anti-criterion 3: the audit hash chain stays valid after PATCH, masked rows and erase', async () => {
      const check = await request(app.getHttpServer())
        .post('/api/audit-logs/integrity/check')
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
      expect(check.body.status).toBe('OK');
      expect(check.body.checkedEntries).toBeGreaterThan(0);
    });
  });
});
