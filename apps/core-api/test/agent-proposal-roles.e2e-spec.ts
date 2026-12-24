import { INestApplication } from '@nestjs/common';
import { CustomerType } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** AUT-2792: agent proposals per role against the real database (guard, site scope, own submissions, blocked actions). */
describe('Agent proposals per role (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let authService: AuthService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let prisma: ReturnType<typeof createTenantAwarePrisma<PrismaService>>;
  let bearer: Record<'OWNER' | 'ADMIN' | 'SALES' | 'TECH' | 'ACCOUNTING', string>;
  let ids: Record<'own' | 'foreign' | 'submitted' | 'closed', string>;

  const previewFor = (siteId: string) => ({ execution_context: { site_id: siteId } });

  async function seedProposal(data: {
    actionType: string;
    siteId?: string;
    traceId?: string;
  }) {
    const created = await prisma.agentProposal.create({
      data: {
        tenant_id: tenant.tenantId,
        trace_id: data.traceId ?? randomUUID(),
        action_type: data.actionType,
        payload_json: {},
        preview_json: data.siteId ? previewFor(data.siteId) : undefined,
        tier: 'PROPOSE',
        status: 'PENDING',
      },
    });
    return created.id;
  }

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    authService = app.get(AuthService);
  });

  afterAll(async () => {
    await teardownTestApp(app);
  });

  beforeEach(async () => {
    tenant = await createTestTenant(basePrisma, 'agent-proposal-roles');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    const mainSiteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);
    const legalEntity = await prisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
    });
    const westSite = await prisma.site.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: legalEntity.id,
        code: 'WEST',
        name: 'West site',
        timezone: 'Europe/Vienna',
        slot_minutes: 30,
        holiday_country_iso: 'AT',
        is_active: true,
      },
    });

    // SALES works in MAIN only.
    const salesUid = `e2e-sales-${randomUUID()}`;
    const salesUser = await basePrisma.user.create({
      data: { firebaseUid: salesUid, email: `${salesUid}@example.com` },
    });
    await seedTestTenantMember(basePrisma, {
      tenantId: tenant.tenantId,
      userId: salesUser.id,
      role: 'SALES',
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenant.tenantId,
        user_id: salesUser.id,
        site_id: mainSiteId,
        is_active: true,
      },
    });
    await basePrisma.user.update({
      where: { id: salesUser.id },
      data: { active_site_id: mainSiteId },
    });

    const submittedTrace = randomUUID();
    ids = {
      own: await seedProposal({
        actionType: 'workshop_order.create',
        siteId: mainSiteId,
      }),
      foreign: await seedProposal({
        actionType: 'workshop_order.create',
        siteId: westSite.id,
      }),
      submitted: await seedProposal({
        actionType: 'workshop_order.create',
        siteId: westSite.id,
        traceId: submittedTrace,
      }),
      closed: await seedProposal({ actionType: 'decision.document_sort' }),
    };
    await prisma.agentActionLog.create({
      data: {
        tenant_id: tenant.tenantId,
        trace_id: submittedTrace,
        actor_type: 'USER',
        on_behalf_of_user_id: salesUid,
        action_type: 'workshop_order.create',
        tier: 'PROPOSE',
        status: 'PROPOSED',
      },
    });

    bearer = {
      OWNER: `Bearer ${createTestAuthToken(authService, tenant, { role: 'OWNER' })}`,
      ADMIN: `Bearer ${createTestAuthToken(authService, tenant)}`,
      SALES: `Bearer ${createTestAuthToken(authService, tenant, { sub: salesUid, email: `${salesUid}@example.com`, role: 'SALES' })}`,
      TECH: await createMemberBearer(basePrisma, authService, tenant, 'TECH'),
      ACCOUNTING: await createMemberBearer(basePrisma, authService, tenant, 'ACCOUNTING'),
    };
  });

  afterEach(async () => {
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
  });

  const listIds = async (role: keyof typeof bearer) => {
    const res = await request(app.getHttpServer())
      .get('/api/agent-proposals')
      .set('Authorization', bearer[role]);
    return { status: res.status, ids: (res.body.data ?? []).map((p: { id: string }) => p.id) };
  };

  it.each(['OWNER', 'ADMIN'] as const)('%s lists every proposal of the tenant', async (role) => {
    const { status, ids: listed } = await listIds(role);
    expect(status).toBe(200);
    expect(listed.sort()).toEqual(Object.values(ids).sort());
  });

  it('SALES lists own-site proposals and own submissions, not foreign ones', async () => {
    const { status, ids: listed } = await listIds('SALES');
    expect(status).toBe(200);
    expect(listed).toEqual(expect.arrayContaining([ids.own, ids.submitted]));
    expect(listed).not.toContain(ids.foreign);
  });

  it.each([
    ['ADMIN'],
    ['SALES'],
  ] as const)('%s pages through every visible proposal with the total on the first page', async (role) => {
    // Same timestamp for all rows: only the id tie-break keeps the pages apart.
    await prisma.agentProposal.updateMany({
      where: { tenant_id: tenant.tenantId, id: { in: [ids.own, ids.foreign, ids.submitted] } },
      data: { createdAt: new Date() },
    });
    const listed: string[] = [];
    const totals: Array<number | null> = [];
    let cursor: string | null = null;
    do {
      const res: request.Response = await request(app.getHttpServer())
        .get('/api/agent-proposals')
        .query({ limit: 1, ...(cursor ? { cursor } : {}) })
        .set('Authorization', bearer[role]);
      expect(res.status).toBe(200);
      listed.push(...res.body.data.map((p: { id: string }) => p.id));
      totals.push(res.body.total);
      cursor = res.body.next_cursor;
    } while (cursor && listed.length <= Object.keys(ids).length);

    const all = await listIds(role);
    expect(new Set(listed)).toEqual(new Set(all.ids));
    expect(listed).toHaveLength(all.ids.length);
    expect(totals[0]).toBe(all.ids.length);
    expect(totals.slice(1).every((value) => value === null)).toBe(true);
  });

  it('AUT-2800: finds and counts the proposal on the oldest of more than 50 matching orders', async () => {
    const siteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        type: CustomerType.COMPANY,
        company_name: 'Fleet Search GmbH',
        first_name: '',
        last_name: '',
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        vin: randomUUID().replaceAll('-', '').slice(0, 17),
        make: 'VW',
        model: 'Caddy',
        year: 2020,
      },
    });
    const orderIds = Array.from({ length: 60 }, () => randomUUID());
    await prisma.workshopOrder.createMany({
      data: orderIds.map((id, n) => ({
        id,
        tenant_id: tenant.tenantId,
        site_id: siteId,
        order_number: `FLEET-${n}`,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        createdAt: new Date(Date.now() - (60 - n) * 60_000),
      })),
    });
    const proposal = await prisma.agentProposal.create({
      data: {
        tenant_id: tenant.tenantId,
        trace_id: randomUUID(),
        action_type: 'workshop_order.add_line',
        payload_json: { workshop_order_id: orderIds[0] },
        tier: 'PROPOSE',
        status: 'PENDING',
      },
    });

    const res = await request(app.getHttpServer())
      .get('/api/agent-proposals')
      .query({ q: 'Fleet Search' })
      .set('Authorization', bearer.ADMIN);

    expect(res.status).toBe(200);
    expect(res.body.data.map((p: { id: string }) => p.id)).toEqual([proposal.id]);
    expect(res.body.total).toBe(1);
  });

  it('SALES gets 404 on a foreign proposal for approve and reject', async () => {
    for (const action of ['approve', 'reject']) {
      const res = await request(app.getHttpServer())
        .post(`/api/agent-proposals/${ids.foreign}/${action}`)
        .set('Authorization', bearer.SALES)
        .send({});
      expect(res.status).toBe(404);
    }
  });

  it('SALES gets 403 AGENT_PROPOSAL_ACTION_NOT_PERMITTED approving decision.document_sort, ADMIN passes the role gate', async () => {
    const sales = await request(app.getHttpServer())
      .post(`/api/agent-proposals/${ids.closed}/approve`)
      .set('Authorization', bearer.SALES);
    expect(sales.status).toBe(403);
    expect(sales.body.code).toBe('AGENT_PROPOSAL_ACTION_NOT_PERMITTED');

    const admin = await request(app.getHttpServer())
      .post(`/api/agent-proposals/${ids.closed}/approve`)
      .set('Authorization', bearer.ADMIN);
    expect(admin.body.code).not.toBe('AGENT_PROPOSAL_ACTION_NOT_PERMITTED');
  });

  it('SALES rejects an own-site proposal', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/agent-proposals/${ids.own}/reject`)
      .set('Authorization', bearer.SALES)
      .send({ reason: 'nicht nötig' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('REJECTED');
  });

  // AUT-2793: decision.document_sort fails inside the claim transaction, the unknown type before it.
  it.each([
    ['decision.document_sort', 'AGENT_PROPOSAL_PAYLOAD_INVALID'],
    ['discount.grant', 'AGENT_PROPOSAL_ACTION_UNAVAILABLE'],
  ])('a failed %s approval keeps reason code and decider in the list', async (actionType, code) => {
    const id = await seedProposal({ actionType });
    await request(app.getHttpServer())
      .post(`/api/agent-proposals/${id}/approve`)
      .set('Authorization', bearer.ADMIN);

    const res = await request(app.getHttpServer())
      .get('/api/agent-proposals')
      .query({ ids: id })
      .set('Authorization', bearer.ADMIN);
    expect(res.body.data[0]).toMatchObject({ status: 'FAILED', reason_code: code });
    expect(res.body.data[0].decided_by).toEqual(expect.any(String));
  });

  it('SALES summary counts the active site and drops after a decision (AUT-2803)', async () => {
    const summary = async () => {
      const res = await request(app.getHttpServer())
        .get('/api/agent-supervision/summary')
        .set('Authorization', bearer.SALES);
      expect(res.status).toBe(200);
      return res.body as { count: number };
    };
    // Own-site and tenant-wide proposals; the two of the other site are not counted.
    expect((await summary()).count).toBe(2);
    await request(app.getHttpServer())
      .post(`/api/agent-proposals/${ids.own}/reject`)
      .set('Authorization', bearer.SALES)
      .send({})
      .expect(200);
    expect((await summary()).count).toBe(1);
  });

  it.each(['TECH', 'ACCOUNTING'] as const)('%s gets 403 on the supervision summary', async (role) => {
    const res = await request(app.getHttpServer())
      .get('/api/agent-supervision/summary')
      .set('Authorization', bearer[role]);
    expect(res.status).toBe(403);
  });

  it.each(['TECH', 'ACCOUNTING'] as const)('%s gets 403 on list, approve and reject', async (role) => {
    const list = await request(app.getHttpServer())
      .get('/api/agent-proposals')
      .set('Authorization', bearer[role]);
    expect(list.status).toBe(403);
    for (const action of ['approve', 'reject']) {
      const res = await request(app.getHttpServer())
        .post(`/api/agent-proposals/${ids.own}/${action}`)
        .set('Authorization', bearer[role])
        .send({});
      expect(res.status).toBe(403);
    }
  });

  async function seedManualProposal() {
    const created = await prisma.agentProposal.create({
      data: {
        tenant_id: tenant.tenantId,
        trace_id: randomUUID(),
        action_type: 'payment.refund_customer',
        payload_json: { amount_cents: 4500 },
        tier: 'HUMAN_ONLY',
        status: 'PENDING',
      },
    });
    return created;
  }

  const complete = (id: string, role: keyof typeof bearer) =>
    request(app.getHttpServer())
      .post(`/api/agent-proposals/${id}/complete-manually`)
      .set('Authorization', bearer[role]);

  it('marks a manual-only proposal as done with person, time and one audit entry', async () => {
    const manual = await seedManualProposal();

    const first = await complete(manual.id, 'ADMIN');
    expect(first.status).toBe(200);
    expect(first.body.status).toBe('EXECUTED');
    expect(first.body.decided_by).toEqual(expect.any(String));
    expect(first.body.decided_at).toEqual(expect.any(String));
    const repeat = await complete(manual.id, 'ADMIN');
    expect(repeat.status).toBe(200);
    expect(repeat.body.decided_at).toBe(first.body.decided_at);

    const logs = await prisma.agentActionLog.findMany({
      where: { tenant_id: tenant.tenantId, trace_id: manual.trace_id },
    });
    expect(logs).toEqual([
      expect.objectContaining({
        status: 'EXECUTED',
        tier: 'HUMAN_ONLY',
        actor_type: 'USER',
        on_behalf_of_user_id: expect.any(String),
      }),
    ]);
  });

  it('refuses to mark a PROPOSE proposal as done', async () => {
    const res = await complete(ids.own, 'ADMIN');
    expect(res.status).toBe(422);
  });

  it.each(['TECH', 'ACCOUNTING'] as const)('%s gets 403 on complete-manually', async (role) => {
    const manual = await seedManualProposal();
    expect((await complete(manual.id, role)).status).toBe(403);
  });

  it('SALES gets 404 marking a proposal it cannot see as done', async () => {
    expect((await complete(ids.foreign, 'SALES')).status).toBe(404);
  });
});
