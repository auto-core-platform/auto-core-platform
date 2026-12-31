import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { sendWhileWorkHoldsTask } from './helpers/workshop-lock-order.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** AUT-2799: an expired proposal is submitted again against the current target. */
describe('Agent proposal resubmit (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let authService: AuthService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let prisma: ReturnType<typeof createTenantAwarePrisma<PrismaService>>;

  const bearerFor = (role: 'OWNER' | 'TECH' | 'ACCOUNTING') =>
    createMemberBearer(basePrisma, authService, tenant, role);

  const resubmit = (id: string, token: string) =>
    request(app.getHttpServer())
      .post(`/api/agent-proposals/${id}/resubmit`)
      .set('Authorization', token);

  async function seed(expiresInMs: number) {
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        type: 'PRIVATE',
        first_name: 'Erika',
        last_name: 'Beispiel',
        phone: '+43 316 000000',
      },
    });
    const proposal = await prisma.agentProposal.create({
      data: {
        tenant_id: tenant.tenantId,
        trace_id: randomUUID(),
        action_type: 'customer.update',
        payload_json: {
          customer_id: customer.id,
          changes: { last_name: 'Muster' },
          reason: 'Name change',
          idempotency_key: randomUUID(),
          before_digest: 'stale',
        },
        status: 'PENDING',
        created_by_agent: 'service-agent',
        expires_at: new Date(Date.now() + expiresInMs),
      },
    });
    return { customer, proposal };
  }

  beforeAll(async () => {
    // The production filter drops codes that are not client-safe.
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    authService = app.get(AuthService);
  });

  beforeEach(async () => {
    tenant = await createTestTenant(basePrisma, 'agent-proposal-resubmit');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    // `customer.update` is disabled by default: the tenant has switched it on.
    await prisma.agentPolicyRule.create({
      data: {
        tenant_id: tenant.tenantId,
        action_type: 'customer.update',
        tier: 'PROPOSE',
        version: 1,
      },
    });
  });

  afterEach(async () => {
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
  });

  afterAll(async () => {
    await teardownTestApp(app);
  });

  it('creates a new pending proposal once, leaves the old one expired and keeps the customer unchanged', async () => {
    const owner = await bearerFor('OWNER');
    const { customer, proposal } = await seed(-60_000);

    const res = await resubmit(proposal.id, owner).expect(201);

    expect(res.body).toMatchObject({
      status: 'PENDING',
      action_type: 'customer.update',
      created_by_agent: 'service-agent',
      preview_json: { resubmitted_from: { id: proposal.id } },
    });
    expect(res.body.id).not.toBe(proposal.id);
    expect(res.body.payload_json.before_digest).not.toBe('stale');
    expect(Date.parse(res.body.expires_at)).toBeGreaterThan(Date.now());
    const old = await prisma.agentProposal.findFirstOrThrow({
      where: { id: proposal.id, tenant_id: tenant.tenantId },
    });
    expect(old.status).toBe('EXPIRED');
    const unchanged = await prisma.customer.findFirstOrThrow({
      where: { id: customer.id, tenant_id: tenant.tenantId },
    });
    expect(unchanged.last_name).toBe('Beispiel');

    const list = await request(app.getHttpServer())
      .get('/api/agent-proposals?status=EXPIRED')
      .set('Authorization', owner)
      .expect(200);
    expect(list.body.data).toMatchObject([
      { id: proposal.id, resubmitted_as: { id: res.body.id, status: 'PENDING' } },
    ]);

    const again = await resubmit(proposal.id, owner).expect(409);
    expect(again.body.code).toBe('AGENT_PROPOSAL_ALREADY_RESUBMITTED');
  });

  it('refuses when the target already holds the proposed value', async () => {
    const owner = await bearerFor('OWNER');
    const { customer, proposal } = await seed(-60_000);
    await prisma.customer.updateMany({
      where: { id: customer.id, tenant_id: tenant.tenantId },
      data: { last_name: 'Muster' },
    });

    const res = await resubmit(proposal.id, owner).expect(400);

    expect(res.body.code).toBe('CUSTOMER_NO_CHANGES');
    await expect(
      prisma.agentProposal.count({ where: { tenant_id: tenant.tenantId } }),
    ).resolves.toBe(1);
  });

  /** An order with one task and a line proposal for it, or for a task that is gone. */
  async function seedLineProposal(expiresInMs: number, taskGone = false) {
    // A line proposal runs in the active site: the tenant's admin works in MAIN.
    const siteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);
    await basePrisma.user.update({
      where: { firebaseUid: tenant.firebaseUid },
      data: { active_site_id: siteId },
    });
    const admin = `Bearer ${createTestAuthToken(authService, tenant)}`;
    const { customer } = await seed(60 * 60 * 1000);
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: customer.id,
        make: 'Skoda',
        model: 'Octavia',
        year: 2020,
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        order_number: `WO-${randomUUID().slice(0, 8)}`,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        tasks: { create: { tenant_id: tenant.tenantId, title: 'Brakes' } },
      },
      include: { tasks: true },
    });
    const proposal = await prisma.agentProposal.create({
      data: {
        tenant_id: tenant.tenantId,
        trace_id: randomUUID(),
        action_type: 'workshop_order.add_line',
        payload_json: {
          agent_id: 'workshop-agent',
          workshop_order_id: order.id,
          workshop_task_id: taskGone ? randomUUID() : order.tasks[0].id,
          line_item: {
            type: 'PART',
            item_no: 'ZZ-1',
            description: 'Brake fluid',
            quantity: 1,
            unit_price_cents: 990,
          },
        },
        preview_json: { execution_context: { site_id: siteId } },
        status: 'PENDING',
        expires_at: new Date(Date.now() + expiresInMs),
      },
    });
    return { admin, order, proposal };
  }

  it('approves a line without holding the site while the order is worked on', async () => {
    const { admin, order, proposal } = await seedLineProposal(60 * 60 * 1000);

    const response = await sendWhileWorkHoldsTask(
      {
        prisma: basePrisma,
        tenantPrisma: prisma,
        tenantId: tenant.tenantId,
        workshopOrderId: order.id,
      },
      () =>
        request(app.getHttpServer())
          .post(`/api/agent-proposals/${proposal.id}/approve`)
          .set('Authorization', admin),
    );

    expect(response.status).toBe(200);
    expect(response.body.status).toBe('EXECUTED');
    const lines = await prisma.workshopTaskLineItem.findMany({
      where: { workshop_task_id: order.tasks[0].id },
    });
    expect(lines).toMatchObject([{ item_no: 'ZZ-1' }]);
  });

  it('names the reason when the task of a line proposal was deleted', async () => {
    const { admin, proposal } = await seedLineProposal(-60_000, true);

    const res = await resubmit(proposal.id, admin).expect(409);

    expect(res.body).toMatchObject({
      code: 'AGENT_PROPOSAL_TARGET_CHANGED',
      message: 'Order changed since the proposal was made; please review',
    });
  });

  it('refuses an open proposal', async () => {
    const owner = await bearerFor('OWNER');
    const { proposal } = await seed(60 * 60 * 1000);

    const res = await resubmit(proposal.id, owner).expect(409);

    expect(res.body.code).toBe('AGENT_PROPOSAL_NOT_EXPIRED');
  });

  it.each(['TECH', 'ACCOUNTING'] as const)('answers 403 to %s', async (role) => {
    const { proposal } = await seed(-60_000);

    await resubmit(proposal.id, await bearerFor(role)).expect(403);
  });
});
