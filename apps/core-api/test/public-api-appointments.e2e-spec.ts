import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const APPOINTMENTS = '/public/v1/appointments';
const DAY_MS = 24 * 60 * 60 * 1000;

type CreatedKey = { id: string; token: string };

/** A slot-grid start `daysAhead` days from now at 11:00 UTC (12:00 or 13:00 Vienna), derived from the clock. */
function slotStart(daysAhead: number, minutes = 0): string {
  const day = new Date(Date.now() + daysAhead * DAY_MS);
  day.setUTCHours(11, minutes, 0, 0);
  return day.toISOString();
}

function body(overrides: Record<string, unknown> = {}) {
  return {
    site_id: siteId,
    duration_minutes: 60,
    scheduled_start_at: slotStart(3),
    customer: {
      name: 'Erika Beispiel',
      email: `partner-${randomUUID().slice(0, 8)}@example.com`,
      phone: '+43 660 1234567',
    },
    vehicle: { plate: 'W 12345 X', make: 'Skoda', model: 'Octavia' },
    reported_issue: 'Bremsen quietschen',
    ...overrides,
  };
}

let siteId: string;

describe('Public appointment API via the MCP write pipeline (e2e, AUT-1152)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let authService: AuthService;
  let tenant: TestTenantResult;
  let admin: string;
  let tenantPrisma: PrismaService;
  let writeKey: CreatedKey;
  let bayId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    prisma = app.get(PrismaService);
    authService = app.get(AuthService);

    tenant = await createTestTenant(prisma, 'public-appointments');
    tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    admin = `Bearer ${createTestAuthToken(authService, tenant, { role: 'ADMIN' })}`;
    await prisma.tenant.update({
      where: { id: tenant.tenantId },
      data: { public_api_write_enabled: true },
    });

    const site = await tenantPrisma.site.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
      select: { id: true },
    });
    siteId = site.id;
    // Open every day 06:00 to 20:00 so the test does not depend on the weekday it runs.
    await tenantPrisma.workshopOpeningHour.updateMany({
      where: { tenant_id: tenant.tenantId, site_id: siteId },
      data: { is_closed: false, open_time: '06:00', close_time: '20:00' },
    });
    const bay = await tenantPrisma.bay.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        name: 'Public bay',
        is_active: true,
      },
    });
    bayId = bay.id;
    writeKey = await createKey(['appointments:write']);
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app, prisma);
  });

  async function createKey(scopes: string[]): Promise<CreatedKey> {
    const res = await request(app.getHttpServer())
      .post('/tenant-api-keys')
      .set('Authorization', admin)
      .send({ name: `Key ${scopes.join(',')}`, scopes })
      .expect(201);
    return { id: res.body.id, token: res.body.token };
  }

  const auth = (key: CreatedKey) => `Bearer ${key.token}`;

  function post(
    payload: unknown,
    options: {
      key?: CreatedKey;
      idempotencyKey?: string;
      dryRun?: boolean;
    } = {},
  ) {
    const req = request(app.getHttpServer())
      .post(`${APPOINTMENTS}${options.dryRun ? '?dry_run=true' : ''}`)
      .set('Authorization', auth(options.key ?? writeKey));
    if (options.idempotencyKey) {
      req.set('Idempotency-Key', options.idempotencyKey);
    }
    return req.send(payload as object);
  }

  async function counts() {
    const [orders, proposals, receipts, events, customers] = await Promise.all([
      tenantPrisma.workshopOrder.count({
        where: { tenant_id: tenant.tenantId },
      }),
      tenantPrisma.agentProposal.count({
        where: { tenant_id: tenant.tenantId },
      }),
      tenantPrisma.mcpWriteCommandReceipt.count({
        where: { tenant_id: tenant.tenantId },
      }),
      tenantPrisma.domainEvent.count({ where: { tenant_id: tenant.tenantId } }),
      tenantPrisma.customer.count({ where: { tenant_id: tenant.tenantId } }),
    ]);
    return { orders, proposals, receipts, events, customers };
  }

  it('dry_run previews the slot and persists no order, proposal, receipt or domain event', async () => {
    const before = await counts();
    const start = slotStart(3);

    const res = await post(body({ scheduled_start_at: start }), {
      dryRun: true,
    }).expect(200);

    expect(res.body).toEqual(
      expect.objectContaining({
        dry_run: true,
        tier: 'PROPOSE',
        scheduled_start_at: start,
      }),
    );
    expect(new Date(res.body.scheduled_end_at).getTime()).toBe(
      new Date(start).getTime() + 60 * 60_000,
    );
    expect(res.body.would_change).toEqual(
      expect.arrayContaining([
        { entity: 'WorkshopOrder', op: 'create', provisional: true },
      ]),
    );
    expect(JSON.stringify(res.body)).not.toContain(bayId);
    expect(await counts()).toEqual(before);
    const logs = await tenantPrisma.agentActionLog.findMany({
      where: {
        tenant_id: tenant.tenantId,
        trace_id: res.body.trace_id,
        status: 'DRY_RUN',
      },
    });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toEqual(
      expect.objectContaining({
        actor_type: 'API_KEY',
        api_key_id: writeKey.id,
      }),
    );
  });

  it('a live request creates a PROPOSE proposal of api_key:<id> and no order until apply', async () => {
    const before = await counts();
    const commandId = randomUUID();

    const res = await post(body(), { idempotencyKey: commandId }).expect(202);

    expect(res.body).toEqual(
      expect.objectContaining({
        status: 'needs_approval',
        command_id: commandId,
      }),
    );
    expect(res.body.payload).toBeUndefined();
    expect(res.body.preview).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain(bayId);

    const proposal = await tenantPrisma.agentProposal.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, id: res.body.pending_action_id },
    });
    expect(proposal).toEqual(
      expect.objectContaining({
        created_by_agent: `api_key:${writeKey.id}`,
        api_key_id: writeKey.id,
        site_id: siteId,
        status: 'PENDING',
        tier: 'PROPOSE',
      }),
    );
    const receipt = await tenantPrisma.mcpWriteCommandReceipt.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, command_id: commandId },
    });
    expect(receipt.api_key_id).toBe(writeKey.id);
    expect(receipt.on_behalf_of_user_id).toBeNull();

    const after = await counts();
    expect(after.orders).toBe(before.orders);
    expect(after.customers).toBe(before.customers);
    expect(after.proposals).toBe(before.proposals + 1);

    const log = await tenantPrisma.agentActionLog.findFirstOrThrow({
      where: {
        tenant_id: tenant.tenantId,
        trace_id: proposal.trace_id,
        status: 'PROPOSED',
      },
    });
    expect(log.actor_type).toBe('API_KEY');
    expect(log.api_key_id).toBe(writeKey.id);
    expect(JSON.stringify(log.input_summary_json)).not.toContain('example.com');
    expect(JSON.stringify(log.input_summary_json)).not.toContain('Erika');
  });

  it('apply creates the order, and the same Idempotency-Key then replays the receipt', async () => {
    const commandId = randomUUID();
    const start = slotStart(4);
    const payload = body({ scheduled_start_at: start });

    const first = await post(payload, { idempotencyKey: commandId }).expect(
      202,
    );
    const ordersBefore = await tenantPrisma.workshopOrder.count({
      where: { tenant_id: tenant.tenantId },
    });
    expect(
      await tenantPrisma.workshopOrder.count({
        where: {
          tenant_id: tenant.tenantId,
          scheduled_start_at: new Date(start),
        },
      }),
    ).toBe(0);

    await request(app.getHttpServer())
      .post(`/agent-proposals/${first.body.pending_action_id}/apply`)
      .set('Authorization', admin)
      .expect(200);

    const order = await tenantPrisma.workshopOrder.findFirstOrThrow({
      where: {
        tenant_id: tenant.tenantId,
        scheduled_start_at: new Date(start),
      },
    });
    expect(order.status).toBe('SCHEDULED');
    expect(order.bay_id).toBe(bayId);

    const replay = await post(payload, { idempotencyKey: commandId }).expect(
      202,
    );
    expect(replay.body.command_id).toBe(commandId);
    expect(replay.body.pending_action_id).toBe(first.body.pending_action_id);
    expect(replay.body.replayed).toBe(true);
    expect(
      await tenantPrisma.workshopOrder.count({
        where: { tenant_id: tenant.tenantId },
      }),
    ).toBe(ordersBefore + 1);
  });

  it('answers 409 on a taken bay: at submit once booked, and at apply for a competing proposal', async () => {
    const start = slotStart(5);
    const a = await post(body({ scheduled_start_at: start }), {
      idempotencyKey: randomUUID(),
    }).expect(202);
    const b = await post(body({ scheduled_start_at: start }), {
      idempotencyKey: randomUUID(),
    }).expect(202);

    await request(app.getHttpServer())
      .post(`/agent-proposals/${a.body.pending_action_id}/apply`)
      .set('Authorization', admin)
      .expect(200);
    const before = {
      customers: await tenantPrisma.customer.count({
        where: { tenant_id: tenant.tenantId },
      }),
      vehicles: await tenantPrisma.vehicle.count({
        where: { tenant_id: tenant.tenantId },
      }),
    };
    const second = await request(app.getHttpServer())
      .post(`/agent-proposals/${b.body.pending_action_id}/apply`)
      .set('Authorization', admin);
    expect(second.status).toBe(409);
    expect(second.body.message).toMatch(/Bay is already occupied/);
    // The failed apply leaves no customer or vehicle behind.
    expect(
      await tenantPrisma.customer.count({
        where: { tenant_id: tenant.tenantId },
      }),
    ).toBe(before.customers);
    expect(
      await tenantPrisma.vehicle.count({
        where: { tenant_id: tenant.tenantId },
      }),
    ).toBe(before.vehicles);

    const submitted = await post(body({ scheduled_start_at: start }), {
      idempotencyKey: randomUUID(),
    }).expect(409);
    expect(submitted.body.code).toBe('PUBLIC_API_SLOT_UNAVAILABLE');
    expect(
      await tenantPrisma.workshopOrder.count({
        where: {
          tenant_id: tenant.tenantId,
          scheduled_start_at: new Date(start),
        },
      }),
    ).toBe(1);
  });

  it('refuses the same Idempotency-Key with another body (409) and a live call without a key (400)', async () => {
    const commandId = randomUUID();
    await post(body({ scheduled_start_at: slotStart(6) }), {
      idempotencyKey: commandId,
    }).expect(202);

    const conflict = await post(body({ scheduled_start_at: slotStart(7) }), {
      idempotencyKey: commandId,
    }).expect(409);
    expect(conflict.body.code).toBe('MCP_COMMAND_IDEMPOTENCY_CONFLICT');

    const missing = await post(body()).expect(400);
    expect(missing.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('reports one reason for an invalid request and 422 for an unknown site', async () => {
    const key = () => ({ idempotencyKey: randomUUID() });
    const tooSoon = await post(
      body({
        scheduled_start_at: new Date(Date.now() + 30 * 60_000).toISOString(),
      }),
      key(),
    ).expect(422);
    expect(tooSoon.body).toEqual(
      expect.objectContaining({
        code: 'PUBLIC_API_APPOINTMENT_INVALID',
        reason: 'TOO_SOON',
      }),
    );
    const farAhead = await post(
      body({ scheduled_start_at: slotStart(120) }),
      key(),
    ).expect(422);
    expect(farAhead.body.reason).toBe('TOO_FAR_AHEAD');
    const offGrid = await post(
      body({ scheduled_start_at: slotStart(8, 15) }),
      key(),
    ).expect(422);
    expect(offGrid.body.reason).toBe('OFF_GRID');
    const outside = await post(
      body({
        scheduled_start_at: new Date(
          `${slotStart(8).slice(0, 10)}T02:00:00.000Z`,
        ).toISOString(),
      }),
      key(),
    ).expect(422);
    expect(outside.body.reason).toBe('OUTSIDE_HOURS');
    const type = await post(
      body({ duration_minutes: undefined, appointment_type_id: randomUUID() }),
      key(),
    ).expect(422);
    expect(type.body.reason).toBe('TYPE_INACTIVE');
    const site = await post(body({ site_id: randomUUID() }), key()).expect(422);
    expect(site.body.code).toBe('PUBLIC_API_SITE_INVALID');
  });

  it('lists free slots without exposing a bay', async () => {
    const from = slotStart(9);
    const to = new Date(
      new Date(from).getTime() + 3 * 60 * 60_000,
    ).toISOString();
    const res = await request(app.getHttpServer())
      .get(`${APPOINTMENTS}/slots`)
      .query({ site_id: siteId, from, to, duration_minutes: 60 })
      .set('Authorization', auth(writeKey))
      .expect(200);
    expect(res.body.duration_minutes).toBe(60);
    expect(res.body.slots.length).toBeGreaterThan(0);
    expect(res.body.slots[0]).toEqual({
      start_at: expect.any(String),
      end_at: expect.any(String),
    });
    expect(JSON.stringify(res.body)).not.toContain(bayId);
  });

  describe('gates', () => {
    const slotsQuery = () => ({
      site_id: siteId,
      from: slotStart(3),
      to: slotStart(4),
      duration_minutes: 60,
    });
    const routes = [
      {
        name: 'POST appointments',
        call: (authorization?: string) => {
          const req = request(app.getHttpServer()).post(APPOINTMENTS);
          if (authorization) req.set('Authorization', authorization);
          return req.set('Idempotency-Key', randomUUID()).send(body());
        },
      },
      {
        name: 'GET appointments/slots',
        call: (authorization?: string) => {
          const req = request(app.getHttpServer())
            .get(`${APPOINTMENTS}/slots`)
            .query(slotsQuery());
          if (authorization) req.set('Authorization', authorization);
          return req;
        },
      },
    ];

    it.each(routes)('$name: 403 without the write scope', async ({ call }) => {
      const readKey = await createKey(['customers:read']);
      await call(auth(readKey)).expect(403);
    });

    it.each(routes)('$name: 401 for an anonymous request', async ({ call }) => {
      await call().expect(401);
    });

    it.each(routes)(
      '$name: 403 PUBLIC_API_WRITE_DISABLED while the flag is off',
      async ({ call }) => {
        await prisma.tenant.update({
          where: { id: tenant.tenantId },
          data: { public_api_write_enabled: false },
        });
        try {
          const res = await call(auth(writeKey)).expect(403);
          expect(res.body.code).toBe('PUBLIC_API_WRITE_DISABLED');
        } finally {
          await prisma.tenant.update({
            where: { id: tenant.tenantId },
            data: { public_api_write_enabled: true },
          });
        }
      },
    );

    it('answers 403 PUBLIC_API_WRITE_DISABLED for a dry run while the flag is off', async () => {
      await prisma.tenant.update({
        where: { id: tenant.tenantId },
        data: { public_api_write_enabled: false },
      });
      try {
        await post(body(), { dryRun: true }).expect(403);
      } finally {
        await prisma.tenant.update({
          where: { id: tenant.tenantId },
          data: { public_api_write_enabled: true },
        });
      }
    });

    it.each(routes)(
      '$name: 403 for a signed-in session member, not a server error',
      async ({ call }) => {
        await call(admin).expect(403);
        const mechanic = `Bearer ${createTestAuthToken(authService, tenant, { role: 'MECHANIC' })}`;
        await call(mechanic).expect(403);
      },
    );
  });
});
