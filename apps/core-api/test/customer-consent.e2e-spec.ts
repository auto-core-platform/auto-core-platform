import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  canContact,
  type LedgerEventSlice,
} from '../src/customer-consent/customer-consent.permissions.js';
import { mintUnsubscribeToken } from '../src/customer-consent/customer-consent-token.helpers.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(30000);

describe('Customer consent ledger (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let authToken: string;
  let otherAuthToken: string;
  let customerId: string;
  let customerEmail: string;
  let otherCustomerId: string;
  let controllerId: string;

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
    const authService = app.get<AuthService>(AuthService);

    const tenantA = await createTestTenant(basePrisma, 'aut589a');
    const tenantB = await createTestTenant(basePrisma, 'aut589b');
    tenantId = tenantA.tenantId;
    otherTenantId = tenantB.tenantId;
    authToken = createTestAuthToken(authService, tenantA);
    otherAuthToken = createTestAuthToken(authService, tenantB);

    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    const otherPrisma = createTenantAwarePrisma(basePrisma, otherTenantId);

    const legalEntity = await prisma.legalEntity.findFirst({
      where: { tenant_id: tenantId, is_active: true },
      select: { id: true },
    });
    controllerId = legalEntity!.id;

    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Sample',
        last_name: 'Customer',
        email: (customerEmail = `aut589-${Date.now()}@example.com`),
        type: 'PRIVATE',
      },
    });
    customerId = customer.id;

    const otherCustomer = await otherPrisma.customer.create({
      data: {
        tenant_id: otherTenantId,
        first_name: 'Other',
        last_name: 'Tenant',
        email: `aut589-other-${Date.now()}@example.com`,
        type: 'PRIVATE',
      },
    });
    otherCustomerId = otherCustomer.id;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenantId);
    await cleanupTestTenantGraph(
      createTenantAwarePrisma(app.get(PrismaService), otherTenantId),
      otherTenantId,
    );
    await teardownTestApp(app);
  });

  it('blocks marketing without consent and honours opt-out over grant', async () => {
    const prefsBefore = await request(app.getHttpServer())
      .get(`/api/customers/${customerId}/communication-preferences`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const marketingBefore = prefsBefore.body.preferences.find(
      (row: { purpose: string; channel: string }) =>
        row.purpose === 'NEWSLETTER' && row.channel === 'EMAIL',
    );
    expect(marketingBefore.allowed).toBe(false);

    const revision = prefsBefore.body.revision;
    await request(app.getHttpServer())
      .post(`/api/customers/${customerId}/communication-events`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        controller_legal_entity_id: controllerId,
        expected_revision: revision,
        idempotency_key: `grant-${Date.now()}`,
        channel: 'EMAIL',
        purpose: 'NEWSLETTER',
        status: 'GRANTED',
        basis: 'CONSENT',
        source: 'PROFILE',
        contact_address: customerEmail,
        text_version: 'mkt-v1',
        text_language: 'en',
        text_snapshot: 'Optional marketing email consent wording shown to the customer.',
      })
      .expect(201);

    const prefsGranted = await request(app.getHttpServer())
      .get(`/api/customers/${customerId}/communication-preferences`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    const marketingGranted = prefsGranted.body.preferences.find(
      (row: { purpose: string; channel: string }) =>
        row.purpose === 'NEWSLETTER' && row.channel === 'EMAIL',
    );
    expect(marketingGranted.allowed).toBe(true);

    await request(app.getHttpServer())
      .post(`/api/customers/${customerId}/communication-events`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        controller_legal_entity_id: controllerId,
        expected_revision: prefsGranted.body.revision,
        idempotency_key: `revoke-${Date.now()}`,
        channel: 'EMAIL',
        purpose: 'NEWSLETTER',
        status: 'REVOKED',
        source: 'PROFILE',
        contact_address: customerEmail,
      })
      .expect(201);

    const consentRows = await prisma.customerConsent.findMany({
      where: { tenant_id: tenantId, customer_id: customerId },
      orderBy: { sequence: 'asc' },
    });
    const events: LedgerEventSlice[] = consentRows.map((row) => ({
      purpose: row.purpose,
      channel: row.channel,
      status: row.status,
      sequence: row.sequence,
      basis: row.basis,
      text_version: row.text_version,
      text_snapshot: row.text_snapshot,
      evidence: row.evidence as LedgerEventSlice['evidence'],
    }));
    const decision = canContact({
      purpose: 'NEWSLETTER',
      channel: 'EMAIL',
      events,
    });
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe('CONTACT_WITHDRAWN');
  });

  it('isolates consent rows by tenant', async () => {
    const foreign = await request(app.getHttpServer())
      .get(`/api/customers/${otherCustomerId}/communication-preferences`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(404);
    expect(foreign.body.message).toMatch(/not found/i);
  });

  it('rejects marketing GRANTED without consent wording', async () => {
    const prefs = await request(app.getHttpServer())
      .get(`/api/customers/${customerId}/communication-preferences`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/customers/${customerId}/communication-events`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        controller_legal_entity_id: controllerId,
        expected_revision: prefs.body.revision,
        idempotency_key: `bad-grant-${Date.now()}`,
        channel: 'EMAIL',
        purpose: 'NEWSLETTER',
        status: 'GRANTED',
        basis: 'CONSENT',
        source: 'IMPORT',
      })
      .expect(400);
  });

  it('does not create communication state rows on preferences read alone', async () => {
    const fresh = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Read',
        last_name: 'Only',
        email: `aut589-read-${Date.now()}@example.com`,
        type: 'PRIVATE',
      },
    });
    await request(app.getHttpServer())
      .get(`/api/customers/${fresh.id}/communication-preferences`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    const states = await prisma.customerCommunicationState.count({
      where: { tenant_id: tenantId, customer_id: fresh.id },
    });
    expect(states).toBe(0);
  });

  it('replayed unsubscribe link keeps a consent granted after the link was issued (AUT-2743)', async () => {
    const fresh = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Unsub',
        last_name: 'Twice',
        email: `aut589-unsub-${Date.now()}@example.com`,
        type: 'PRIVATE',
      },
    });
    const prefs = await request(app.getHttpServer())
      .get(`/api/customers/${fresh.id}/communication-preferences`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const grantBody = {
      controller_legal_entity_id: controllerId,
      channel: 'EMAIL',
      purpose: 'NEWSLETTER',
      status: 'GRANTED',
      basis: 'CONSENT',
      source: 'PROFILE',
      contact_address: fresh.email!,
      text_version: 'mkt-v1',
      text_snapshot: 'Marketing consent wording.',
    };

    await request(app.getHttpServer())
      .post(`/api/customers/${fresh.id}/communication-events`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        ...grantBody,
        expected_revision: prefs.body.revision,
        idempotency_key: `grant-a-${Date.now()}`,
      })
      .expect(201);

    const token = mintUnsubscribeToken();
    await prisma.customerConsentUnsubscribeToken.create({
      data: {
        tenant_id: tenantId,
        controller_legal_entity_id: controllerId,
        customer_id: fresh.id,
        channel: 'EMAIL',
        contact_fingerprint: 'fp-test',
        token_sha256: token.sha256,
        retain_until: new Date('2099-01-01'),
      },
    });

    const firstUse = await request(app.getHttpServer())
      .post(`/api/public/consent-unsubscribe/${token.raw}`)
      .expect(200);
    expect(firstUse.headers['cache-control']).toBe('no-store');
    expect(firstUse.headers['referrer-policy']).toBe('no-referrer');

    const prefsAfterRevoke = await request(app.getHttpServer())
      .get(`/api/customers/${fresh.id}/communication-preferences`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const afterFirstUse = prefsAfterRevoke.body.preferences.find(
      (row: { purpose: string; channel: string }) =>
        row.purpose === 'NEWSLETTER' && row.channel === 'EMAIL',
    );
    expect(afterFirstUse.allowed).toBe(false);

    await request(app.getHttpServer())
      .post(`/api/customers/${fresh.id}/communication-events`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        ...grantBody,
        expected_revision: prefsAfterRevoke.body.revision,
        idempotency_key: `grant-b-${Date.now()}`,
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/public/consent-unsubscribe/${token.raw}`)
      .expect(200);

    const prefsFinal = await request(app.getHttpServer())
      .get(`/api/customers/${fresh.id}/communication-preferences`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    const marketing = prefsFinal.body.preferences.find(
      (row: { purpose: string; channel: string }) =>
        row.purpose === 'NEWSLETTER' && row.channel === 'EMAIL',
    );
    expect(marketing.allowed).toBe(true);
  });

  describe('recordCommunicationEvent guards (AUT-1643)', () => {
    const grantBody = () => ({
      controller_legal_entity_id: controllerId,
      channel: 'EMAIL',
      purpose: 'NEWSLETTER',
      status: 'GRANTED',
      basis: 'CONSENT',
      source: 'PROFILE',
      contact_address: 'guard.customer@example.com',
      text_version: 'mkt-v1',
      text_snapshot: 'Marketing consent wording.',
    });

    async function createFreshCustomer(label: string) {
      return prisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: label,
          last_name: 'Guard',
          email: `aut1643-${label}-${Date.now()}@example.com`,
          type: 'PRIVATE',
        },
      });
    }

    async function readState(id: string) {
      const rows = await prisma.customerConsent.count({
        where: { tenant_id: tenantId, customer_id: id },
      });
      const state = await prisma.customerCommunicationState.findFirst({
        where: { tenant_id: tenantId, customer_id: id },
        select: { revision: true },
      });
      return { rows, revision: state?.revision };
    }

    it('rejects a stale expected_revision with 409 and leaves ledger and revision unchanged', async () => {
      const fresh = await createFreshCustomer('stale');
      const prefs = await request(app.getHttpServer())
        .get(`/api/customers/${fresh.id}/communication-preferences`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      await request(app.getHttpServer())
        .post(`/api/customers/${fresh.id}/communication-events`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          ...grantBody(),
          expected_revision: prefs.body.revision,
          idempotency_key: `stale-grant-${Date.now()}`,
        })
        .expect(201);

      const before = await readState(fresh.id);
      expect(before.rows).toBe(1);
      expect(before.revision).toBe(prefs.body.revision + 1);

      // current revision - 1 (outdated client)
      await request(app.getHttpServer())
        .post(`/api/customers/${fresh.id}/communication-events`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          ...grantBody(),
          expected_revision: before.revision! - 1,
          idempotency_key: `stale-minus-${Date.now()}`,
        })
        .expect(409);

      // current revision + 1 (revision from the future)
      await request(app.getHttpServer())
        .post(`/api/customers/${fresh.id}/communication-events`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          ...grantBody(),
          expected_revision: before.revision! + 1,
          idempotency_key: `stale-plus-${Date.now()}`,
        })
        .expect(409);

      expect(await readState(fresh.id)).toEqual(before);
    });

    it('replays an identical request with the same idempotency_key without a second ledger row', async () => {
      const fresh = await createFreshCustomer('idem');
      const prefs = await request(app.getHttpServer())
        .get(`/api/customers/${fresh.id}/communication-preferences`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      const body = {
        ...grantBody(),
        expected_revision: prefs.body.revision,
        idempotency_key: `idem-${Date.now()}`,
      };

      const first = await request(app.getHttpServer())
        .post(`/api/customers/${fresh.id}/communication-events`)
        .set('Authorization', `Bearer ${authToken}`)
        .send(body)
        .expect(201);
      const second = await request(app.getHttpServer())
        .post(`/api/customers/${fresh.id}/communication-events`)
        .set('Authorization', `Bearer ${authToken}`)
        .send(body)
        .expect(201);

      expect(second.body.id).toBe(first.body.id);
      expect(second.body.sequence).toBe(first.body.sequence);
      expect(second.body.revision).toBe(first.body.revision);
      expect(first.body.revision).toBe(prefs.body.revision + 1);

      const after = await readState(fresh.id);
      expect(after.rows).toBe(1);
      expect(after.revision).toBe(prefs.body.revision + 1);
    });
  });

  it('records audit log entries for consent changes', async () => {
    const audit = await prisma.auditLog.findFirst({
      where: {
        tenant_id: tenantId,
        entity_type: 'CustomerConsent',
      },
      orderBy: { occurred_at: 'desc' },
    });
    expect(audit).toBeTruthy();
  });
});

describe('Customer consent multi-LE (e2e, AUT-1103)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let authToken: string;
  let customerId: string;
  let secondLeId: string;

  beforeAll(async () => {
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    const basePrisma = app.get<PrismaService>(PrismaService);
    const authService = app.get<AuthService>(AuthService);

    const tenant = await createTestTenant(basePrisma, 'aut1103');
    tenantId = tenant.tenantId;
    authToken = createTestAuthToken(authService, tenant);
    prisma = createTenantAwarePrisma(basePrisma, tenantId);

    const secondLe = await prisma.legalEntity.create({
      data: {
        tenant_id: tenantId,
        name: 'Second Legal Entity GmbH',
        country_iso: 'AT',
        is_active: true,
      },
    });
    secondLeId = secondLe.id;

    const secondSite = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: secondLeId,
        code: 'S2',
        name: 'Second Site',
        is_active: true,
      },
    });

    const user = await basePrisma.user.findFirst({
      where: { active_tenant_id: tenantId },
      select: { id: true },
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenantId,
        user_id: user!.id,
        site_id: secondSite.id,
        is_active: true,
      },
    });

    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Multi',
        last_name: 'Entity',
        email: `aut1103-${Date.now()}@example.com`,
        type: 'PRIVATE',
      },
    });
    customerId = customer.id;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenantId);
    await teardownTestApp(app);
  });

  // Regression (AUT-1103): production error filter dropped COMMUNICATION_CONTROLLER_REQUIRED to HTTP_400.
  it('returns 400 with code COMMUNICATION_CONTROLLER_REQUIRED on 2-LE tenant when param is omitted', async () => {
    const prefsRes = await request(app.getHttpServer())
      .get(`/api/customers/${customerId}/communication-preferences`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(400);
    expect(prefsRes.body.code).toBe('COMMUNICATION_CONTROLLER_REQUIRED');

    const historyRes = await request(app.getHttpServer())
      .get(`/api/customers/${customerId}/communication-history`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(400);
    expect(historyRes.body.code).toBe('COMMUNICATION_CONTROLLER_REQUIRED');
  });

  it('loads preferences and history when controller_legal_entity_id is sent and reports active state LEs on customer detail', async () => {
    const detailBefore = await request(app.getHttpServer())
      .get(`/api/customers/${customerId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(detailBefore.body.communication_controller_legal_entity_ids).toEqual([]);

    const prefsRes = await request(app.getHttpServer())
      .get(
        `/api/customers/${customerId}/communication-preferences?controller_legal_entity_id=${secondLeId}`,
      )
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(prefsRes.body.controller_legal_entity_id).toBe(secondLeId);

    await request(app.getHttpServer())
      .get(
        `/api/customers/${customerId}/communication-history?controller_legal_entity_id=${secondLeId}`,
      )
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/customers/${customerId}/communication-events`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        controller_legal_entity_id: secondLeId,
        expected_revision: prefsRes.body.revision,
        idempotency_key: `aut1103-grant-${Date.now()}`,
        channel: 'EMAIL',
        purpose: 'NEWSLETTER',
        status: 'GRANTED',
        basis: 'CONSENT',
        source: 'PROFILE',
        contact_address: 'multi.entity@example.com',
        text_version: 'mkt-v1',
        text_language: 'de',
        text_snapshot: 'Marketing consent text.',
      })
      .expect(201);

    const detailAfter = await request(app.getHttpServer())
      .get(`/api/customers/${customerId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(detailAfter.body.communication_controller_legal_entity_ids).toEqual([
      secondLeId,
    ]);
  });
});
