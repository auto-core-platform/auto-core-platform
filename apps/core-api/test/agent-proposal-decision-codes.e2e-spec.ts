import { INestApplication } from '@nestjs/common';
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
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** AUT-2798: refused decisions carry their own code, and the second person learns that theirs was not taken. */
describe('Agent proposal decision codes (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let authService: AuthService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let prisma: ReturnType<typeof createTenantAwarePrisma<PrismaService>>;
  let first: string;
  let second: string;

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    authService = app.get(AuthService);
  });

  afterAll(async () => {
    await teardownTestApp(app);
  });

  beforeEach(async () => {
    tenant = await createTestTenant(basePrisma, 'agent-decision-codes');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    first = `Bearer ${createTestAuthToken(authService, tenant)}`;
    second = await createMemberBearer(basePrisma, authService, tenant, 'OWNER');
  });

  afterEach(async () => {
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
  });

  async function seed(
    data: {
      actionType?: string;
      tier?: 'PROPOSE' | 'HUMAN_ONLY';
      expiresInMs?: number;
    } = {},
  ) {
    const created = await prisma.agentProposal.create({
      data: {
        tenant_id: tenant.tenantId,
        trace_id: randomUUID(),
        action_type: data.actionType ?? 'workshop_order.create',
        payload_json: {},
        tier: data.tier ?? 'PROPOSE',
        status: 'PENDING',
        expires_at: new Date(Date.now() + (data.expiresInMs ?? DAY_MS)),
      },
    });
    return created.id;
  }

  const decide = (
    bearer: string,
    id: string,
    action: 'approve' | 'reject',
    reason?: string,
  ) =>
    request(app.getHttpServer())
      .post(`/api/agent-proposals/${id}/${action}`)
      .set('Authorization', bearer)
      .send(reason ? { reason } : {});

  it('answers 409 AGENT_PROPOSAL_ALREADY_DECIDED to the second person rejecting and keeps the first reason', async () => {
    const id = await seed();
    expect((await decide(first, id, 'reject', 'Grund P')).status).toBe(200);

    const late = await decide(second, id, 'reject', 'Grund Q');
    expect(late.status).toBe(409);
    expect(late.body.code).toBe('AGENT_PROPOSAL_ALREADY_DECIDED');

    const stored = await prisma.agentProposal.findFirstOrThrow({
      where: { id },
    });
    expect(stored.reason).toBe('Grund P');
  });

  it('gives only one of two parallel rejections by different people a 200', async () => {
    const id = await seed();
    const answers = await Promise.all([
      decide(first, id, 'reject', 'Grund P'),
      decide(second, id, 'reject', 'Grund Q'),
    ]);
    expect(answers.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(answers.find((res) => res.status === 409)?.body.code).toBe(
      'AGENT_PROPOSAL_ALREADY_DECIDED',
    );
  });

  it('stays idempotent when the same person rejects twice', async () => {
    const id = await seed();
    await decide(first, id, 'reject', 'Grund P').expect(200);
    const retry = await decide(first, id, 'reject', 'Grund P');
    expect(retry.status).toBe(200);
    expect(retry.body.status).toBe('REJECTED');
  });

  it('answers 409 AGENT_PROPOSAL_ALREADY_DECIDED when approving a rejected proposal', async () => {
    const id = await seed();
    await decide(first, id, 'reject').expect(200);
    const late = await decide(second, id, 'approve');
    expect(late.status).toBe(409);
    expect(late.body.code).toBe('AGENT_PROPOSAL_ALREADY_DECIDED');
  });

  it.each(['approve', 'reject'] as const)(
    'answers 422 AGENT_PROPOSAL_EXPIRED on %s after the deadline',
    async (action) => {
      const id = await seed({ expiresInMs: -DAY_MS });
      const res = await decide(first, id, action);
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('AGENT_PROPOSAL_EXPIRED');
    },
  );

  it('answers 422 AGENT_PROPOSAL_MANUAL_ONLY for a HUMAN_ONLY proposal', async () => {
    const id = await seed({ tier: 'HUMAN_ONLY' });
    const res = await decide(first, id, 'approve');
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('AGENT_PROPOSAL_MANUAL_ONLY');
  });

  it('answers 400 AGENT_PROPOSAL_NOT_EXECUTABLE for an action without automatic execution', async () => {
    const id = await seed({ actionType: 'unsupported.action_type' });
    const res = await decide(first, id, 'approve');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('AGENT_PROPOSAL_NOT_EXECUTABLE');
  });

  it.each(['/api/agent-actions', '/api/decision-shadow-logs'])(
    'answers 403 FORBIDDEN_PERMISSION on %s for TECH',
    async (path) => {
      const tech = await createMemberBearer(
        basePrisma,
        authService,
        tenant,
        'TECH',
      );
      const res = await request(app.getHttpServer())
        .get(path)
        .set('Authorization', tech);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN_PERMISSION');
    },
  );
});
