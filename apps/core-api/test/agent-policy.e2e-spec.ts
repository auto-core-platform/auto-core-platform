import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AgentPolicyTier, AuditLogAction } from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import { AGENT_POLICY_AUDIT_SOURCE } from '../src/agent-policy/agent-policy.constants.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Agent policy (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantA: Awaited<ReturnType<typeof createTestTenant>>;
  let tenantB: Awaited<ReturnType<typeof createTestTenant>>;
  let authHeaderA: string;
  let authHeaderB: string;
  let prismaA: PrismaService;

  beforeAll(async () => {
    app = await createE2eApp();

    prisma = app.get(PrismaService);
    const authService = app.get(AuthService);

    tenantA = await createTestTenant(prisma, 'agent-policy-a');
    tenantB = await createTestTenant(prisma, 'agent-policy-b');

    authHeaderA = `Bearer ${createTestAuthToken(authService, tenantA)}`;
    authHeaderB = `Bearer ${createTestAuthToken(authService, tenantB)}`;
    prismaA = createTenantAwarePrisma(prisma, tenantA.tenantId);
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenantA.tenantId);
    await cleanupTestTenantGraph(prisma, tenantB.tenantId);
    await teardownTestApp(app, prisma);
  });

  it('lists seeded platform defaults for OWNER/ADMIN', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/agent-policy/rules')
      .set('Authorization', authHeaderA)
      .expect(200);

    const addLine = response.body.data.find(
      (rule: { action_type: string }) =>
        rule.action_type === 'workshop_order.add_line',
    );
    expect(addLine?.tier).toBe(AgentPolicyTier.AUTO);
    expect(addLine?.source).toBe('platform');
  });

  it('keeps MCP writes Off until a tenant admin enables a rule', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/agent-policy/rules')
      .set('Authorization', authHeaderA)
      .expect(200);

    const mcpWriteActions = [
      'workshop_order.create',
      'inventory.part_reserve',
      'inventory.part_release',
      'workshop_order.propose_line',
    ];
    for (const actionType of mcpWriteActions) {
      const rule = response.body.data.find(
        (candidate: { action_type: string }) =>
          candidate.action_type === actionType,
      );
      expect(rule).toMatchObject({
        action_type: actionType,
        enabled: false,
        source: 'platform',
      });
    }

    await request(app.getHttpServer())
      .put('/api/agent-policy/rules/workshop_order.create')
      .set('Authorization', authHeaderA)
      .send({ tier: AgentPolicyTier.AUTO, enabled: true })
      .expect(200);

    const evaluation = await request(app.getHttpServer())
      .post('/api/agent-policy/evaluate')
      .set('Authorization', authHeaderA)
      .send({ action_type: 'workshop_order.create', context: {} })
      .expect(200);

    expect(evaluation.body.tier).toBe(AgentPolicyTier.AUTO);
  });

  it('allows stricter partial conditions and evaluates against merged caps', async () => {
    await request(app.getHttpServer())
      .put('/api/agent-policy/rules/workshop_order.add_line')
      .set('Authorization', authHeaderB)
      .send({
        tier: AgentPolicyTier.AUTO,
        conditions: { amount_max: 100 },
      })
      .expect(200);

    const aboveCap = await request(app.getHttpServer())
      .post('/api/agent-policy/evaluate')
      .set('Authorization', authHeaderB)
      .send({
        action_type: 'workshop_order.add_line',
        context: { amount_eur: 150 },
      })
      .expect(200);
    expect(aboveCap.body.tier).toBe(AgentPolicyTier.PROPOSE);

    const belowCap = await request(app.getHttpServer())
      .post('/api/agent-policy/evaluate')
      .set('Authorization', authHeaderB)
      .send({
        action_type: 'workshop_order.add_line',
        context: { amount_eur: 50 },
      })
      .expect(200);
    expect(belowCap.body.tier).toBe(AgentPolicyTier.AUTO);
  });

  it('keeps platform customer_facing when tenant sends empty conditions', async () => {
    await request(app.getHttpServer())
      .put('/api/agent-policy/rules/estimate.send_customer_message')
      .set('Authorization', authHeaderB)
      .send({ tier: AgentPolicyTier.PROPOSE, conditions: {} })
      .expect(200);

    const evaluation = await request(app.getHttpServer())
      .post('/api/agent-policy/evaluate')
      .set('Authorization', authHeaderB)
      .send({ action_type: 'estimate.send_customer_message', context: {} })
      .expect(200);

    expect(evaluation.body.tier).toBe(AgentPolicyTier.PROPOSE);

    const listed = await request(app.getHttpServer())
      .get('/api/agent-policy/rules')
      .set('Authorization', authHeaderB)
      .expect(200);
    const rule = listed.body.data.find(
      (entry: { action_type: string }) =>
        entry.action_type === 'estimate.send_customer_message',
    );
    expect(rule?.conditions.customer_facing).toBe(true);
  });

  it('rejects looser tenant conditions than platform default', async () => {
    await request(app.getHttpServer())
      .put('/api/agent-policy/rules/workshop_order.add_line')
      .set('Authorization', authHeaderA)
      .send({
        tier: AgentPolicyTier.AUTO,
        conditions: { amount_max: null },
      })
      .expect(422);

    await request(app.getHttpServer())
      .put('/api/agent-policy/rules/workshop_order.add_line')
      .set('Authorization', authHeaderB)
      .send({
        tier: AgentPolicyTier.AUTO,
        conditions: { amount_max: 501 },
      })
      .expect(422);
  });

  it('uses the latest rule version even when it is disabled', async () => {
    await request(app.getHttpServer())
      .put('/api/agent-policy/rules/document.sort')
      .set('Authorization', authHeaderA)
      .send({ tier: AgentPolicyTier.AUTO, enabled: true })
      .expect(200);

    const disabled = await request(app.getHttpServer())
      .put('/api/agent-policy/rules/document.sort')
      .set('Authorization', authHeaderA)
      .send({ tier: AgentPolicyTier.AUTO, enabled: false })
      .expect(200);

    const list = await request(app.getHttpServer())
      .get('/api/agent-policy/rules')
      .set('Authorization', authHeaderA)
      .expect(200);
    const listed = list.body.data.find(
      (rule: { action_type: string }) => rule.action_type === 'document.sort',
    );
    expect(listed?.version).toBe(disabled.body.version);
    expect(listed?.enabled).toBe(false);

    const evaluation = await request(app.getHttpServer())
      .post('/api/agent-policy/evaluate')
      .set('Authorization', authHeaderA)
      .send({ action_type: 'document.sort', context: {} })
      .expect(200);

    expect(evaluation.body.tier).toBe(AgentPolicyTier.HUMAN_ONLY);
    expect(evaluation.body.reasons).toContain('rule_disabled_fail_closed');
    expect(evaluation.body.rule_id).toBe(disabled.body.id);
  });

  it('rejects tenant tiers looser than platform default', async () => {
    await request(app.getHttpServer())
      .put('/api/agent-policy/rules/sales_order.apply_discount')
      .set('Authorization', authHeaderA)
      .send({ tier: AgentPolicyTier.AUTO, enabled: true })
      .expect(422);

    await request(app.getHttpServer())
      .put('/api/agent-policy/rules/sales_order.apply_discount')
      .set('Authorization', authHeaderA)
      .send({ tier: AgentPolicyTier.HUMAN_ONLY, enabled: true })
      .expect(200);
  });

  it('writes audit log with before/after on rule change', async () => {
    const update = await request(app.getHttpServer())
      .put('/api/agent-policy/rules/workshop_order.add_line')
      .set('Authorization', authHeaderA)
      .send({ tier: AgentPolicyTier.PROPOSE, enabled: true })
      .expect(200);

    const audit = await prismaA.auditLog.findFirst({
      where: {
        entity_type: 'AgentPolicyRule',
        entity_id: update.body.id,
        action: AuditLogAction.UPDATE,
        source: AGENT_POLICY_AUDIT_SOURCE,
      },
      orderBy: { occurred_at: 'desc' },
    });

    expect(audit?.before).toBeTruthy();
    expect(audit?.after).toBeTruthy();
    expect(audit?.diff).toBeTruthy();
  });

  it('records switching a rule off in the audit log diff', async () => {
    const update = await request(app.getHttpServer())
      .put('/api/agent-policy/rules/customer.create')
      .set('Authorization', authHeaderA)
      .send({ tier: AgentPolicyTier.PROPOSE, enabled: true })
      .expect(200);
    expect(update.body.manual_only).toBe(false);
    const off = await request(app.getHttpServer())
      .put('/api/agent-policy/rules/customer.create')
      .set('Authorization', authHeaderA)
      .send({ tier: AgentPolicyTier.PROPOSE, enabled: false })
      .expect(200);

    const audit = await prismaA.auditLog.findFirst({
      where: { entity_type: 'AgentPolicyRule', entity_id: off.body.id },
    });

    expect(audit?.diff).toMatchObject({
      enabled: { before: true, after: false },
    });
  });

  it('marks hard-floor actions as manual-only in the rule list', async () => {
    const list = await request(app.getHttpServer())
      .get('/api/agent-policy/rules')
      .set('Authorization', authHeaderA)
      .expect(200);
    const manualOnly = new Map<string, boolean>(
      list.body.data.map(
        (rule: { action_type: string; manual_only: boolean }) => [
          rule.action_type,
          rule.manual_only,
        ],
      ),
    );

    expect(manualOnly.get('invoice.finalize')).toBe(true);
    expect(manualOnly.get('customer.create')).toBe(false);
  });

  it.each(['SALES', 'TECH'] as const)(
    'refuses %s reading and changing the rules with 403',
    async (role) => {
      const header = await createMemberBearer(
        prisma,
        app.get(AuthService),
        tenantA,
        role,
      );

      await request(app.getHttpServer())
        .get('/api/agent-policy/rules')
        .set('Authorization', header)
        .expect(403);
      await request(app.getHttpServer())
        .put('/api/agent-policy/rules/customer.create')
        .set('Authorization', header)
        .send({ tier: AgentPolicyTier.PROPOSE, enabled: true })
        .expect(403);
    },
  );

  it('evaluates amount escalation and hard floor', async () => {
    await request(app.getHttpServer())
      .put('/api/agent-policy/rules/inventory.part_reserve')
      .set('Authorization', authHeaderA)
      .send({ tier: AgentPolicyTier.AUTO, enabled: true })
      .expect(200);

    const escalated = await request(app.getHttpServer())
      .post('/api/agent-policy/evaluate')
      .set('Authorization', authHeaderA)
      .send({
        action_type: 'inventory.part_reserve',
        context: { amount_eur: 900 },
      })
      .expect(200);

    expect(escalated.body.tier).toBe(AgentPolicyTier.PROPOSE);
    expect(escalated.body.reasons).toContain('amount_above_threshold');

    const floor = await request(app.getHttpServer())
      .post('/api/agent-policy/evaluate')
      .set('Authorization', authHeaderA)
      .send({ action_type: 'invoice.finalize', context: {} })
      .expect(200);

    expect(floor.body.tier).toBe(AgentPolicyTier.HUMAN_ONLY);
    expect(floor.body.reasons).toContain('hard_floor_category');
  });

  it('enforces tenant isolation for rules and updates', async () => {
    await runWithTenantContext(tenantA.tenantId, async () => {
      await prisma.agentPolicyRule.create({
        data: {
          tenant_id: tenantA.tenantId,
          action_type: 'workshop_order.add_line',
          tier: AgentPolicyTier.HUMAN_ONLY,
          conditions_json: { amount_max: 500 },
          enabled: true,
          version: 99,
        },
      });
    });

    const tenantBList = await request(app.getHttpServer())
      .get('/api/agent-policy/rules')
      .set('Authorization', authHeaderB)
      .expect(200);

    const tenantBOverride = tenantBList.body.data.find(
      (rule: { action_type: string; version: number }) =>
        rule.action_type === 'workshop_order.add_line' && rule.version === 99,
    );
    expect(tenantBOverride).toBeUndefined();

    await request(app.getHttpServer())
      .put('/api/agent-policy/rules/workshop_order.add_line')
      .set('Authorization', authHeaderB)
      .send({ tier: AgentPolicyTier.HUMAN_ONLY })
      .expect(200);

    const techTenant = await createTestTenant(prisma, 'agent-policy-tech');
    const techUser = await prisma.user.create({
      data: {
        firebaseUid: `tech-agent-policy-${techTenant.tenantId}`,
        email: `tech-agent-policy-${techTenant.tenantId}@example.com`,
      },
    });
    await runWithTenantContext(techTenant.tenantId, async () => {
      await seedTestTenantMember(prisma, {
        tenantId: techTenant.tenantId,
        userId: techUser.id,
        role: 'TECH',
      });
    });
    const techHeader = `Bearer ${createTestAuthToken(app.get(AuthService), {
      ...techTenant,
      firebaseUid: techUser.firebaseUid!,
      email: techUser.email,
      role: 'TECH',
    })}`;

    await request(app.getHttpServer())
      .get('/api/agent-policy/rules')
      .set('Authorization', techHeader)
      .expect(403);

    await cleanupTestTenantGraph(prisma, techTenant.tenantId);
  });
});
