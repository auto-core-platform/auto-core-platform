import { INestApplication } from '@nestjs/common';
import { TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { canContact } from '../src/customer-consent/customer-consent.permissions.js';
import { readMarketingContactFlags } from '../src/customer/customer-marketing-flags.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { createRoleBearer } from './helpers/role-session.js';
import { mintListScopeContext } from './helpers/list-scope-context.js';
import { AuthService } from '../src/auth/auth.service.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

type FlagState = {
  active: boolean;
  origin: string | null;
  set_at: string | null;
  removed_at: string | null;
  removal_reason: string | null;
  consent_event_id: string | null;
};

describe('Customer advertising block (e2e, AUT-4333)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let otherTenant: TestTenantResult;
  let owner: string;
  let otherOwner: string;
  const bearer = {} as Record<TenantMemberRole, string>;
  let controllerId: string;

  beforeAll(async () => {
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'aut4333a');
    otherTenant = await createTestTenant(basePrisma, 'aut4333b');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    const auth = app.get(AuthService);
    owner = createTestAuthToken(auth, tenant);
    otherOwner = createTestAuthToken(auth, otherTenant);
    const site = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
    });
    controllerId = site.legal_entity_id!;
    for (const role of ['ADMIN', 'SALES', 'TECH', 'ACCOUNTING'] as const) {
      bearer[role] = await createRoleBearer(
        app,
        basePrisma,
        tenant,
        site.id,
        role,
      );
    }
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await cleanupTestTenantGraph(
      createTenantAwarePrisma(basePrisma, otherTenant.tenantId),
      otherTenant.tenantId,
    );
    await teardownTestApp(app);
  });

  const createCustomer = (customFields?: Record<string, unknown>) =>
    prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Sample',
        last_name: 'Blocked',
        email: `aut4333-${Math.random().toString(36).slice(2)}@example.com`,
        type: 'PRIVATE',
        ...(customFields ? { custom_fields: customFields as never } : {}),
      },
    });

  const api = () => request(app.getHttpServer());
  const getBlock = async (id: string, token = owner) =>
    (
      await api()
        .get(`/api/customers/${id}/advertising-block`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body as { mail_stop: FlagState; privacy_objection: FlagState };
  const setBlock = (id: string, token = owner) =>
    api()
      .post(`/api/customers/${id}/advertising-block`)
      .set('Authorization', `Bearer ${token}`);
  const removeBlock = (id: string, body: object, token = owner) =>
    api()
      .post(`/api/customers/${id}/advertising-block/remove`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  const liftObjection = (id: string, body: object, token = owner) =>
    api()
      .post(`/api/customers/${id}/privacy-objection/remove`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  async function grantConsent(customerId: string): Promise<string> {
    const prefs = await api()
      .get(`/api/customers/${customerId}/communication-preferences`)
      .set('Authorization', `Bearer ${owner}`)
      .expect(200);
    const res = await api()
      .post(`/api/customers/${customerId}/communication-events`)
      .set('Authorization', `Bearer ${owner}`)
      .send({
        controller_legal_entity_id: controllerId,
        expected_revision: prefs.body.revision,
        idempotency_key: `grant-${Math.random()}`,
        channel: 'EMAIL',
        purpose: 'NEWSLETTER',
        status: 'GRANTED',
        basis: 'CONSENT',
        source: 'PROFILE',
        contact_address: 'sample@example.com',
        text_version: 'mkt-v1',
        text_snapshot: 'Consent wording shown to the customer.',
      })
      .expect(201);
    return res.body.id as string;
  }

  const flagsOf = async (id: string) =>
    readMarketingContactFlags(
      (await prisma.customer.findFirstOrThrow({ where: { id } })).custom_fields,
    );

  const audits = (id: string) =>
    prisma.auditLog.findMany({
      where: {
        tenant_id: tenant.tenantId,
        entity_id: id,
        source: { startsWith: 'customer.' },
      },
      orderBy: { occurred_at: 'asc' },
    });

  it('shows an imported block without a date as origin IMPORT', async () => {
    const customer = await createCustomer({ mail_stop: true });
    const state = await getBlock(customer.id);
    expect(state.mail_stop).toMatchObject({
      active: true,
      origin: 'IMPORT',
      set_at: null,
    });
    expect(state.privacy_objection.active).toBe(false);
  });

  it('shows no block for a customer without flags', async () => {
    const customer = await createCustomer();
    const state = await getBlock(customer.id);
    expect(state.mail_stop.active).toBe(false);
    expect(state.privacy_objection.active).toBe(false);
  });

  it('lets staff set the block with person and date, audits it once, and keeps order messages allowed', async () => {
    const customer = await createCustomer();
    await setBlock(customer.id, bearer.SALES).expect(201);
    await setBlock(customer.id, bearer.SALES).expect(201);

    const state = await getBlock(customer.id);
    expect(state.mail_stop).toMatchObject({ active: true, origin: 'PERSON' });
    expect(state.mail_stop.set_at).not.toBeNull();

    const rows = await audits(customer.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      source: 'customer.advertising_block.set',
      before: { mail_stop: false },
      after: { mail_stop: true },
    });

    const stored = await prisma.customer.findFirstOrThrow({
      where: { id: customer.id },
    });
    const flags = readMarketingContactFlags(stored.custom_fields);
    for (const purpose of [
      'ORDER_COMMUNICATION',
      'INVOICE_DELIVERY',
    ] as const) {
      expect(
        canContact({
          purpose,
          channel: 'EMAIL',
          events: [],
          ...flags,
          transactionalProjection: { orderEmailConfirmed: true },
        }).reason,
      ).not.toBe('CONTACT_WITHDRAWN');
    }
    const prefs = await api()
      .get(`/api/customers/${customer.id}/communication-preferences`)
      .set('Authorization', `Bearer ${owner}`)
      .expect(200);
    const newsletter = prefs.body.preferences.find(
      (row: { purpose: string; channel: string }) =>
        row.purpose === 'NEWSLETTER' && row.channel === 'EMAIL',
    );
    expect(newsletter).toMatchObject({
      allowed: false,
      reason: 'CONTACT_WITHDRAWN',
    });
  });

  it('refuses removal without reason or consent and keeps the block', async () => {
    const customer = await createCustomer();
    await setBlock(customer.id).expect(201);
    const res = await removeBlock(customer.id, { reason: '   ' }).expect(400);
    expect(res.body.code).toBe('ADVERTISING_BLOCK_EVIDENCE_REQUIRED');
    expect((await flagsOf(customer.id)).mailStop).toBe(true);
  });

  it('removes the block with a reason, keeps the reason on the record and masks it in the audit', async () => {
    const customer = await createCustomer({ mail_stop: true });
    await removeBlock(customer.id, { reason: 'Asked for offers again' }).expect(
      201,
    );
    const state = await getBlock(customer.id);
    expect(state.mail_stop).toMatchObject({
      active: false,
      removal_reason: 'Asked for offers again',
    });
    const rows = await audits(customer.id);
    expect(rows.at(-1)).toMatchObject({
      source: 'customer.mail_stop.remove',
      before: { mail_stop: true },
      after: { mail_stop: false },
    });
    expect(JSON.stringify(rows)).not.toContain('Asked for offers again');
    const res = await removeBlock(customer.id, { reason: 'again' }).expect(409);
    expect(res.body.code).toBe('ADVERTISING_BLOCK_NOT_ACTIVE');
  });

  it('never removes the block when a new consent is recorded, and accepts that consent as proof', async () => {
    const customer = await createCustomer();
    const before = await grantConsent(customer.id);
    await setBlock(customer.id).expect(201);
    expect((await getBlock(customer.id)).mail_stop.consent_event_id).toBeNull();
    const stale = await removeBlock(customer.id, {
      consent_event_id: before,
    }).expect(400);
    expect(stale.body.code).toBe('ADVERTISING_BLOCK_CONSENT_INVALID');

    const fresh = await grantConsent(customer.id);
    const state = await getBlock(customer.id);
    expect(state.mail_stop).toMatchObject({
      active: true,
      consent_event_id: fresh,
    });

    await removeBlock(customer.id, { consent_event_id: fresh }).expect(201);
    expect((await flagsOf(customer.id)).mailStop).toBe(false);
  });

  it('lifts a privacy objection only with a new consent and a reason, and only for owner or admin', async () => {
    const customer = await createCustomer({
      privacy_objection: true,
      mail_stop: true,
    });
    const consent = await grantConsent(customer.id);
    const body = { reason: 'Signed a new consent', consent_event_id: consent };

    for (const partial of [
      { reason: body.reason },
      { consent_event_id: consent },
    ]) {
      const res = await liftObjection(customer.id, partial).expect(400);
      expect(res.body.code).toBe('PRIVACY_OBJECTION_EVIDENCE_REQUIRED');
    }
    await liftObjection(customer.id, body, bearer.SALES).expect(403);
    expect((await flagsOf(customer.id)).privacyObjection).toBe(true);

    await liftObjection(customer.id, body, bearer.ADMIN).expect(201);
    expect(await flagsOf(customer.id)).toEqual({
      privacyObjection: false,
      mailStop: true,
    });
  });

  it.each(['TECH', 'ACCOUNTING'] as const)(
    'refuses every block operation to %s with 403',
    async (role) => {
      const customer = await createCustomer({ mail_stop: true });
      const token = bearer[role];
      await api()
        .get(`/api/customers/${customer.id}/advertising-block`)
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
      await setBlock(customer.id, token).expect(403);
      await removeBlock(customer.id, { reason: 'x' }, token).expect(403);
      await liftObjection(customer.id, { reason: 'x' }, token).expect(403);
      expect((await flagsOf(customer.id)).mailStop).toBe(true);
    },
  );

  it('hides the customer of another tenant (404) and changes nothing', async () => {
    const customer = await createCustomer({ mail_stop: true });
    await api()
      .get(`/api/customers/${customer.id}/advertising-block`)
      .set('Authorization', `Bearer ${otherOwner}`)
      .expect(404);
    await setBlock(customer.id, otherOwner).expect(404);
    await removeBlock(customer.id, { reason: 'x' }, otherOwner).expect(404);
    await liftObjection(customer.id, { reason: 'x' }, otherOwner).expect(404);
    expect((await flagsOf(customer.id)).mailStop).toBe(true);
  });

  it('filters the list and the count to blocked customers', async () => {
    const blocked = await createCustomer({ mail_stop: true });
    const objected = await createCustomer({ privacy_objection: true });
    const free = await createCustomer();

    const offset = await api()
      .get('/api/customers?advertising_blocked=true&pageSize=100')
      .set('Authorization', `Bearer ${owner}`)
      .expect(200);
    const offsetIds = (offset.body.data as { id: string }[]).map((c) => c.id);
    expect(offsetIds).toEqual(
      expect.arrayContaining([blocked.id, objected.id]),
    );
    expect(offsetIds).not.toContain(free.id);

    const { scopeContext } = await mintListScopeContext(app, owner);
    const cursor = await api()
      .get(
        '/api/customers?pagination=cursor&advertising_blocked=true&limit=100',
      )
      .set('Authorization', `Bearer ${owner}`)
      .set('X-ACP-Scope-Context', scopeContext)
      .expect(200);
    const cursorIds = (cursor.body.data as { id: string }[]).map((c) => c.id);
    expect(cursorIds).toEqual(
      expect.arrayContaining([blocked.id, objected.id]),
    );
    expect(cursorIds).not.toContain(free.id);

    const count = await api()
      .get('/api/customers/capped-count?advertising_blocked=true')
      .set('Authorization', `Bearer ${owner}`)
      .set('X-ACP-Scope-Context', scopeContext)
      .expect(200);
    expect(count.body.count).toBe(cursorIds.length);
  });
});
