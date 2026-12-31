import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { DOMAIN_EVENT_TYPES } from '../src/domain-event-store/domain-event.constants.js';
import { DomainEventStoreService } from '../src/domain-event-store/domain-event-store.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { verifyWebhook } from '../src/public-api/webhooks/standard-webhooks.js';
import {
  WEBHOOK_MAX_ATTEMPTS,
  WEBHOOK_RETRY_DELAYS_MS,
  WEBHOOK_RETRY_WINDOW_MS,
} from '../src/public-api/webhooks/webhook-delivery.policy.js';
import { WebhookDeliveryRunnerService } from '../src/public-api/webhooks/webhook-delivery-runner.service.js';
import { WEBHOOK_CLOCK } from '../src/public-api/webhooks/webhook-clock.js';
import {
  OUTBOUND_NETWORK,
  type OutboundPostRequest,
} from '../src/common/net/outbound-network.js';
import { isSchedulerEnabled } from '../src/scheduler/scheduler-enabled.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createSiteMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const PUBLIC_IP = '93.184.216.34';
const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60_000;

/** Replaces DNS and sockets. `statusByHost` answers per hostname, `down` simulates an unreachable target. */
/** Simulated wall clock: starts at `at`, moves with real time, and jumps by `virtualMs` per slow send. */
const clock = {
  base: new Date(),
  realBase: Date.now(),
  virtualMs: 0,
  set(at: Date) {
    this.base = at;
    this.realBase = Date.now();
    this.virtualMs = 0;
  },
  now() {
    return new Date(
      this.base.getTime() + (Date.now() - this.realBase) + this.virtualMs,
    );
  },
};

const network = {
  sendDurationMs: 0,
  statusByHost: new Map<string, number>(),
  down: false,
  posts: [] as OutboundPostRequest[],
  resolve() {
    return Promise.resolve([PUBLIC_IP]);
  },
  post(req: OutboundPostRequest) {
    this.posts.push(req);
    clock.virtualMs += this.sendDurationMs;
    if (this.down) {
      return Promise.reject(new Error('connect ECONNREFUSED'));
    }
    return Promise.resolve({
      status: this.statusByHost.get(req.hostname) ?? 204,
    });
  },
};

function resetNetwork() {
  network.statusByHost.clear();
  network.down = false;
  network.sendDurationMs = 0;
  network.posts = [];
}

/** A slot-grid start `daysAhead` days from now at 11:00 UTC, derived from the clock. */
function slotStart(daysAhead: number): string {
  const day = new Date(Date.now() + daysAhead * DAY_MS);
  day.setUTCHours(11, 0, 0, 0);
  return day.toISOString();
}

type Sent = {
  type: string;
  sequence: string;
  headers: OutboundPostRequest['headers'];
  raw: string;
};

describe('Webhook fan-out, retry, DLQ and replay (e2e, AUT-1157)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantPrisma: PrismaService;
  let runner: WebhookDeliveryRunnerService;
  let store: DomainEventStoreService;
  let tenant: TestTenantResult;
  let siteId: string;
  let owner: string;
  let tech: string;
  let sales: string;
  let admin: string;
  let otherOwner: string;
  let otherTenant: TestTenantResult;
  const originalKey = process.env.SECRET_ENCRYPTION_KEY;
  let hostCounter = 0;

  beforeAll(async () => {
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(OUTBOUND_NETWORK)
      .useValue(network)
      .overrideProvider(WEBHOOK_CLOCK)
      .useValue(clock)
      .compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    // Tests drive the runner directly; the timer would race with them.
    if (isSchedulerEnabled()) {
      app.get(SchedulerRegistry).deleteCronJob('webhook-delivery-runner');
    }
    prisma = app.get(PrismaService);
    runner = app.get(WebhookDeliveryRunnerService);
    store = app.get(DomainEventStoreService);
    const authService = app.get(AuthService);

    tenant = await createTestTenant(prisma, 'webhook-fanout');
    otherTenant = await createTestTenant(prisma, 'webhook-fanout-other');
    tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    const otherSiteId = await resolveTestMainSiteId(
      prisma,
      otherTenant.tenantId,
    );
    owner = await createSiteMemberBearer(
      prisma,
      authService,
      tenant,
      'OWNER',
      siteId,
    );
    tech = await createMemberBearer(prisma, authService, tenant, 'TECH');
    sales = await createMemberBearer(prisma, authService, tenant, 'SALES');
    otherOwner = await createSiteMemberBearer(
      prisma,
      authService,
      otherTenant,
      'OWNER',
      otherSiteId,
    );
    admin = `Bearer ${createTestAuthToken(authService, tenant, { role: 'ADMIN' })}`;
    await setFlag(true);
    await tenantPrisma.workshopOpeningHour.updateMany({
      where: { tenant_id: tenant.tenantId, site_id: siteId },
      data: { is_closed: false, open_time: '06:00', close_time: '20:00' },
    });
    await tenantPrisma.bay.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        name: 'Webhook bay',
        is_active: true,
      },
    });
    await prisma.tenant.update({
      where: { id: otherTenant.tenantId },
      data: { public_api_write_enabled: true },
    });
  });

  afterAll(async () => {
    await tenantPrisma.domainEventConsumerProgress.deleteMany({});
    await createTenantAwarePrisma(
      prisma,
      otherTenant.tenantId,
    ).domainEventConsumerProgress.deleteMany({});
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await cleanupTestTenantGraph(prisma, otherTenant.tenantId);
    await teardownTestApp(app, prisma);
    if (originalKey === undefined) {
      delete process.env.SECRET_ENCRYPTION_KEY;
    } else {
      process.env.SECRET_ENCRYPTION_KEY = originalKey;
    }
  });

  beforeEach(async () => {
    resetNetwork();
    await setFlag(true);
    // Every test starts without endpoints, deliveries and cursor of the previous one.
    await tenantPrisma.webhookDelivery.deleteMany({});
    await tenantPrisma.webhookEndpoint.deleteMany({});
    await tenantPrisma.domainEventConsumerProgress.deleteMany({});
  });

  function setFlag(enabled: boolean) {
    return prisma.tenant.update({
      where: { id: tenant.tenantId },
      data: { public_api_write_enabled: enabled },
    });
  }

  const http = () => request(app.getHttpServer());

  /** Creates an endpoint on a fresh hostname so tests can answer per target. */
  async function createEndpoint(
    options: { eventTypes?: string[]; bearer?: string } = {},
  ) {
    hostCounter += 1;
    const host = `hooks-${hostCounter}.partner.test`;
    const res = await http()
      .post('/webhook-endpoints')
      .set('Authorization', options.bearer ?? owner)
      .send({
        name: `Hook ${hostCounter}`,
        url: `https://${host}/in`,
        ...(options.eventTypes ? { eventTypes: options.eventTypes } : {}),
      })
      .expect(201);
    return {
      id: res.body.id as string,
      secret: res.body.secret as string,
      host,
    };
  }

  async function appendEvent(
    eventType: string = DOMAIN_EVENT_TYPES.workshopOrderReadyV1,
    occurredAt: Date = new Date(),
  ): Promise<{ eventId: string; sequence: bigint }> {
    const entityId = randomUUID();
    const appended = await tenantPrisma.$transaction((tx) =>
      store.appendInTx(tx, {
        tenantId: tenant.tenantId,
        siteId,
        entityId,
        eventType,
        occurrenceKey: `${eventType}:${entityId}`,
        occurredAt,
        traceId: randomUUID(),
        payload: {},
      }),
    );
    if (!appended) {
      throw new Error('event was not appended');
    }
    return appended;
  }

  const tick = (now: Date = new Date()) => {
    clock.set(now);
    return runner.run();
  };

  function sent(host: string): Sent[] {
    return network.posts
      .filter((post) => post.hostname === host)
      .map((post) => {
        const parsed = JSON.parse(post.body) as {
          type: string;
          sequence: string;
        };
        return {
          type: parsed.type,
          sequence: parsed.sequence,
          headers: post.headers,
          raw: post.body,
        };
      });
  }

  function deliveries(endpointId: string) {
    return tenantPrisma.webhookDelivery.findMany({
      where: { tenant_id: tenant.tenantId, endpoint_id: endpointId },
      orderBy: { event_sequence: 'asc' },
    });
  }

  describe('scenario 1: a committed event gets one signed delivery per enabled matching endpoint', () => {
    it('sends the event an applied appointment write commits, signed, to each matching endpoint only', async () => {
      const all = await createEndpoint();
      const scheduledOnly = await createEndpoint({
        eventTypes: ['workshop_order.scheduled.*'],
      });
      const otherType = await createEndpoint({
        eventTypes: ['workshop_estimate.*'],
      });
      const key = await http()
        .post('/tenant-api-keys')
        .set('Authorization', admin)
        .send({ name: 'Appointments', scopes: ['appointments:write'] })
        .expect(201);
      const proposed = await http()
        .post('/public/v1/appointments')
        .set('Authorization', `Bearer ${key.body.token}`)
        .set('Idempotency-Key', randomUUID())
        .send({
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
        })
        .expect(202);
      await http()
        .post(`/agent-proposals/${proposed.body.pending_action_id}/apply`)
        .set('Authorization', admin)
        .expect(200);

      await tick();

      const event = await tenantPrisma.domainEvent.findFirstOrThrow({
        where: {
          tenant_id: tenant.tenantId,
          event_type: DOMAIN_EVENT_TYPES.workshopOrderScheduledV1,
        },
      });
      for (const target of [all, scheduledOnly]) {
        const rows = await deliveries(target.id);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          domain_event_id: event.id,
          status: 'DELIVERED',
          attempt_count: 1,
          last_status_code: 204,
        });
        const [post] = sent(target.host);
        expect(post.type).toBe('workshop_order.scheduled.v1');
        expect(post.sequence).toBe(event.sequence.toString());
        expect(
          verifyWebhook([target.secret], post.headers, post.raw, new Date()),
        ).toBe(true);
        expect(post.headers['webhook-id']).toBe(`msg_${rows[0].id}`);
      }
      expect(await deliveries(otherType.id)).toHaveLength(0);
      expect(sent(otherType.host)).toHaveLength(0);
    });
  });

  describe('scenario 2: a failing target is retried on a schedule and ends in the DLQ', () => {
    it('retries a 500 with jitter and no tight loop, holds later events back and dead-letters after 9 attempts', async () => {
      const target = await createEndpoint();
      network.statusByHost.set(target.host, 500);
      const first = await appendEvent();
      const second = await appendEvent();
      const start = new Date();

      // The simulated clock moves with real time, and the runner reads it after the send: a retry is due
      // `delay` after tick time plus the real time the tick took. Measure that time to bound the wait.
      const timedTick = async (at: Date) => {
        const startedAt = Date.now();
        await tick(at);
        return Date.now() - startedAt;
      };
      let tickMs = await timedTick(start);
      await tick(start);
      await tick(new Date(start.getTime() + 5_000));
      expect(sent(target.host)).toHaveLength(1);

      let now = start;
      let head = (await deliveries(target.id))[0];
      // No retry is due after the 24 h mark of the first attempt (nextAttemptAt). With high jitter the sum of
      // the delays passes that mark, and the last retry is moved forward to it: its wait is then shorter.
      const mark = head.first_attempt_at!.getTime() + WEBHOOK_RETRY_WINDOW_MS;
      for (let attempt = 1; attempt < WEBHOOK_MAX_ATTEMPTS; attempt += 1) {
        const base = WEBHOOK_RETRY_DELAYS_MS[attempt - 1];
        const due = head.next_attempt_at.getTime();
        const wait = due - now.getTime();
        expect(due).toBeLessThanOrEqual(mark);
        if (due < mark) {
          expect(wait).toBeGreaterThanOrEqual(Math.round(base * 0.9) - 1);
        }
        expect(wait).toBeLessThanOrEqual(Math.round(base * 1.1) + 1 + tickMs);
        now = head.next_attempt_at;
        tickMs = await timedTick(now);
        head = (await deliveries(target.id))[0];
      }

      const [dead, behind] = await deliveries(target.id);
      expect(dead).toMatchObject({
        status: 'DEAD',
        attempt_count: WEBHOOK_MAX_ATTEMPTS,
        dead_reason: 'RETRY_BUDGET_EXHAUSTED',
      });
      // The first attempt runs a few real milliseconds after `start`, so allow a small tolerance.
      expect(now.getTime() - start.getTime()).toBeLessThanOrEqual(
        WEBHOOK_RETRY_WINDOW_MS + 5_000,
      );
      const posts = sent(target.host);
      expect(
        posts.slice(0, WEBHOOK_MAX_ATTEMPTS).map((post) => post.sequence),
      ).toEqual(Array(WEBHOOK_MAX_ATTEMPTS).fill(first.sequence.toString()));
      // H1: a retry keeps the webhook-id and carries a fresh timestamp and signature.
      const ids = new Set(
        posts
          .slice(0, WEBHOOK_MAX_ATTEMPTS)
          .map((post) => post.headers['webhook-id']),
      );
      const signatures = new Set(
        posts
          .slice(0, WEBHOOK_MAX_ATTEMPTS)
          .map((post) => post.headers['webhook-signature']),
      );
      expect(ids.size).toBe(1);
      expect(signatures.size).toBe(WEBHOOK_MAX_ATTEMPTS);
      // The second event waits behind the first (order per endpoint); the dead letter on a quiet endpoint disables it.
      expect(behind).toMatchObject({ status: 'PENDING', attempt_count: 0 });
      const list = await http()
        .get('/webhook-endpoints')
        .set('Authorization', owner)
        .expect(200);
      expect(list.body.data[0]).toMatchObject({
        enabled: false,
        disabledReason: 'REPEATED_FAILURES',
        deadCount: 1,
        pendingCount: 1,
        lastDeliveredAt: null,
      });
      // Nothing is sent while it is off; once re-enabled it takes up the next event.
      expect(posts).toHaveLength(WEBHOOK_MAX_ATTEMPTS);
      network.statusByHost.set(target.host, 204);
      await http()
        .post(`/webhook-endpoints/${target.id}/enable`)
        .set('Authorization', owner)
        .expect(200);
      await tick(new Date(now.getTime() + 1000));
      expect(sent(target.host).pop()?.sequence).toBe(
        second.sequence.toString(),
      );
    });

    it('keeps the committed event when the target is down, and replay finds it', async () => {
      const target = await createEndpoint();
      network.down = true;
      const event = await appendEvent();
      const now = new Date();

      await tick(now);

      const [row] = await deliveries(target.id);
      expect(row).toMatchObject({
        status: 'PENDING',
        last_outcome: 'NETWORK_ERROR',
      });
      expect(
        await tenantPrisma.domainEvent.count({
          where: { tenant_id: tenant.tenantId, id: event.eventId },
        }),
      ).toBe(1);

      await tenantPrisma.webhookDelivery.deleteMany({
        where: { endpoint_id: target.id },
      });
      network.down = false;
      const replay = await http()
        .post(`/webhook-endpoints/${target.id}/replay`)
        .set('Authorization', owner)
        .send({ fromSequence: event.sequence.toString() })
        .expect(200);
      expect(replay.body).toMatchObject({
        created: 1,
        requeued: 0,
        alreadyDelivered: 0,
        nextFromSequence: null,
      });
      await tick(new Date(now.getTime() + 1000));
      expect(sent(target.host).map((post) => post.sequence)).toContain(
        event.sequence.toString(),
      );
    });
  });

  describe('scenario 3: a dead letter on a quiet endpoint disables it until it is re-enabled', () => {
    it('disables on a 401 when nothing was delivered in 72 h, stops POSTing and resumes in order after enable', async () => {
      const target = await createEndpoint();
      const healthy = await createEndpoint();
      network.statusByHost.set(target.host, 401);
      const events = [
        await appendEvent(),
        await appendEvent(),
        await appendEvent(),
      ];

      await tick();

      expect(sent(target.host)).toHaveLength(1);
      const rows = await deliveries(target.id);
      expect(rows.map((row) => row.status)).toEqual([
        'DEAD',
        'PENDING',
        'PENDING',
      ]);
      expect(rows[0]).toMatchObject({
        attempt_count: 1,
        dead_reason: 'PERMANENT_FAILURE',
        last_status_code: 401,
      });
      const list = await http()
        .get('/webhook-endpoints')
        .set('Authorization', owner)
        .expect(200);
      expect(
        list.body.data.find((row: { id: string }) => row.id === target.id),
      ).toMatchObject({
        id: target.id,
        enabled: false,
        disabledReason: 'AUTH_FAILURES',
      });

      const later = await appendEvent();
      await tick();
      expect(sent(target.host)).toHaveLength(1);

      // The healthy endpoint keeps receiving; the disabled one only queues the event.
      expect(sent(healthy.host)).toHaveLength(4);
      expect(
        (await deliveries(target.id)).map((row) => row.domain_event_id),
      ).toContain(later.eventId);

      network.statusByHost.set(target.host, 204);
      const enabled = await http()
        .post(`/webhook-endpoints/${target.id}/enable`)
        .set('Authorization', owner)
        .expect(200);
      expect(enabled.body).toMatchObject({
        enabled: true,
        disabledReason: null,
        disabledAt: null,
      });
      await tick();
      expect(
        sent(target.host)
          .slice(1)
          .map((post) => post.sequence),
      ).toEqual([
        events[1].sequence.toString(),
        events[2].sequence.toString(),
        later.sequence.toString(),
      ]);
    });

    it('signs with the time of each send, not the start of the run', async () => {
      const target = await createEndpoint();
      network.sendDurationMs = 6 * MINUTE_MS;
      await appendEvent();
      await appendEvent();
      await appendEvent();

      await tick();

      const posts = network.posts.filter(
        (post) => post.hostname === target.host,
      );
      expect(posts).toHaveLength(3);
      const stamps = posts.map((post) =>
        Number(post.headers['webhook-timestamp']),
      );
      expect(stamps[1] - stamps[0]).toBeGreaterThanOrEqual(6 * 60 - 1);
      expect(stamps[2] - stamps[1]).toBeGreaterThanOrEqual(6 * 60 - 1);
      // Each signature is within the 5 minute tolerance of the moment it was sent.
      posts.forEach((post, index) => {
        const sentAt = new Date(stamps[index] * 1000 + 1000);
        expect(
          verifyWebhook([target.secret], post.headers, post.body, sentAt),
        ).toBe(true);
      });
      const rows = await deliveries(target.id);
      expect(
        rows[2].delivered_at!.getTime() - rows[0].delivered_at!.getTime(),
      ).toBeGreaterThanOrEqual(12 * MINUTE_MS - 1000);
    });

    it('keeps an endpoint enabled when it delivered within 72 h, and disables it after a quiet period', async () => {
      const target = await createEndpoint();
      const delivered = new Date();
      await appendEvent();
      await tick(delivered);
      network.statusByHost.set(target.host, 401);
      await appendEvent();

      await tick(new Date(delivered.getTime() + 60 * MINUTE_MS));

      let list = await http()
        .get('/webhook-endpoints')
        .set('Authorization', owner)
        .expect(200);
      expect(list.body.data[0]).toMatchObject({
        enabled: true,
        disabledReason: null,
      });
      expect((await deliveries(target.id)).map((row) => row.status)).toEqual([
        'DELIVERED',
        'DEAD',
      ]);

      await appendEvent();
      await tick(new Date(delivered.getTime() + 73 * 60 * MINUTE_MS));
      list = await http()
        .get('/webhook-endpoints')
        .set('Authorization', owner)
        .expect(200);
      expect(list.body.data[0]).toMatchObject({
        enabled: false,
        disabledReason: 'AUTH_FAILURES',
      });
    });

    it('disables at once on a 410, even after a recent success', async () => {
      const target = await createEndpoint();
      await appendEvent();
      await tick();
      network.statusByHost.set(target.host, 410);
      await appendEvent();

      await tick();

      const list = await http()
        .get('/webhook-endpoints')
        .set('Authorization', owner)
        .expect(200);
      expect(list.body.data[0]).toMatchObject({
        enabled: false,
        disabledReason: 'ENDPOINT_GONE',
      });
    });

    it('does not disable on a 429, which is retried', async () => {
      const target = await createEndpoint();
      network.statusByHost.set(target.host, 429);
      await appendEvent();

      await tick();

      const [row] = await deliveries(target.id);
      expect(row).toMatchObject({ status: 'PENDING', last_status_code: 429 });
      const list = await http()
        .get('/webhook-endpoints')
        .set('Authorization', owner)
        .expect(200);
      expect(list.body.data[0]).toMatchObject({ enabled: true });
    });
  });

  describe('scenario 4: replay from a sequence', () => {
    it('sends missing and dead-lettered deliveries once, in sequence order, and leaves delivered ones alone', async () => {
      const target = await createEndpoint();
      const events = [];
      for (let i = 0; i < 5; i += 1) {
        events.push(await appendEvent());
      }
      await tick();
      expect(sent(target.host)).toHaveLength(5);
      // e2 and e4 lost their delivery rows, e5 is in the DLQ.
      await tenantPrisma.webhookDelivery.deleteMany({
        where: {
          endpoint_id: target.id,
          domain_event_id: { in: [events[1].eventId, events[3].eventId] },
        },
      });
      await tenantPrisma.webhookDelivery.updateMany({
        where: { endpoint_id: target.id, domain_event_id: events[4].eventId },
        data: { status: 'DEAD', dead_reason: 'PERMANENT_FAILURE' },
      });
      network.posts = [];

      const replay = await http()
        .post(`/webhook-endpoints/${target.id}/replay`)
        .set('Authorization', owner)
        .send({ fromSequence: events[1].sequence.toString() })
        .expect(200);
      expect(replay.body).toEqual({
        created: 2,
        requeued: 1,
        alreadyDelivered: 1,
        nextFromSequence: null,
      });
      await tick();

      expect(sent(target.host).map((post) => post.sequence)).toEqual([
        events[1].sequence.toString(),
        events[3].sequence.toString(),
        events[4].sequence.toString(),
      ]);
      const again = await http()
        .post(`/webhook-endpoints/${target.id}/replay`)
        .set('Authorization', owner)
        .send({ fromSequence: events[0].sequence.toString() })
        .expect(200);
      expect(again.body).toEqual({
        created: 0,
        requeued: 0,
        alreadyDelivered: 5,
        nextFromSequence: null,
      });
      await tick();
      expect(sent(target.host)).toHaveLength(3);
      expect(
        (await deliveries(target.id)).every(
          (row) => row.status === 'DELIVERED',
        ),
      ).toBe(true);
    });

    it('replays only events of the last 30 days', async () => {
      const target = await createEndpoint();
      const old = await appendEvent(
        DOMAIN_EVENT_TYPES.workshopOrderReadyV1,
        new Date(Date.now() - 31 * DAY_MS),
      );
      const recent = await appendEvent();

      const replay = await http()
        .post(`/webhook-endpoints/${target.id}/replay`)
        .set('Authorization', owner)
        .send({ fromSequence: old.sequence.toString() })
        .expect(200);

      expect(replay.body.created).toBe(1);
      const rows = await deliveries(target.id);
      expect(rows.map((row) => row.domain_event_id)).toEqual([recent.eventId]);
    });

    it('is role gated, flag gated and tenant scoped', async () => {
      const target = await createEndpoint();
      const paths = [
        ['post', `/webhook-endpoints/${target.id}/replay`],
        ['post', `/webhook-endpoints/${target.id}/enable`],
        ['get', `/webhook-endpoints/${target.id}/deliveries`],
      ] as const;
      for (const [method, path] of paths) {
        for (const bearer of [tech, sales]) {
          await http()
            [method](path)
            .set('Authorization', bearer)
            .send({ fromSequence: '0' })
            .expect(403);
        }
      }
      await http()
        .post(`/webhook-endpoints/${target.id}/replay`)
        .set('Authorization', otherOwner)
        .send({ fromSequence: '0' })
        .expect(404);
      await http()
        .post(`/webhook-endpoints/${target.id}/replay`)
        .set('Authorization', owner)
        .send({ fromSequence: 'x' })
        .expect(400);
      await setFlag(false);
      const off = await http()
        .post(`/webhook-endpoints/${target.id}/replay`)
        .set('Authorization', owner)
        .send({ fromSequence: '0' })
        .expect(403);
      expect(off.body.code).toBe('PUBLIC_API_WRITE_DISABLED');
    });

    it('pages deliveries by sequence with a cursor', async () => {
      const target = await createEndpoint();
      const events = [
        await appendEvent(),
        await appendEvent(),
        await appendEvent(),
        await appendEvent(),
        await appendEvent(),
      ];
      await tick();
      const path = `/webhook-endpoints/${target.id}/deliveries`;

      const first = await http()
        .get(`${path}?limit=2`)
        .set('Authorization', owner)
        .expect(200);
      const second = await http()
        .get(`${path}?limit=2&beforeSequence=${first.body.nextCursor}`)
        .set('Authorization', owner)
        .expect(200);
      const third = await http()
        .get(`${path}?limit=2&beforeSequence=${second.body.nextCursor}`)
        .set('Authorization', owner)
        .expect(200);

      const sequences = [first, second, third].flatMap((page) =>
        page.body.data.map((row: { sequence: string }) => row.sequence),
      );
      expect(sequences).toEqual(
        [...events].reverse().map((event) => event.sequence.toString()),
      );
      expect(first.body.nextCursor).toBe(events[3].sequence.toString());
      expect(third.body.nextCursor).toBeNull();
      await http()
        .get(`${path}?limit=0`)
        .set('Authorization', owner)
        .expect(400);
      await http()
        .get(`${path}?beforeSequence=x`)
        .set('Authorization', owner)
        .expect(400);
    });

    it('writes an audit entry for a replay', async () => {
      const target = await createEndpoint();
      const event = await appendEvent();

      await http()
        .post(`/webhook-endpoints/${target.id}/replay`)
        .set('Authorization', owner)
        .send({ fromSequence: event.sequence.toString() })
        .expect(200);

      const entries = await tenantPrisma.auditLog.findMany({
        where: { entity_type: 'WebhookEndpoint', entity_id: target.id },
      });
      expect(entries.map((entry) => entry.after)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            replayFromSequence: event.sequence.toString(),
            created: 1,
          }),
        ]),
      );
    });

    it('lists deliveries of an endpoint with their status', async () => {
      const target = await createEndpoint();
      network.statusByHost.set(target.host, 404);
      const event = await appendEvent();
      await tick();

      const res = await http()
        .get(`/webhook-endpoints/${target.id}/deliveries?status=DEAD`)
        .set('Authorization', owner)
        .expect(200);

      expect(res.body.data).toEqual([
        expect.objectContaining({
          eventId: event.eventId,
          sequence: event.sequence.toString(),
          status: 'DEAD',
          attempts: 1,
          lastStatusCode: 404,
        }),
      ]);
      const none = await http()
        .get(`/webhook-endpoints/${target.id}/deliveries?status=DELIVERED`)
        .set('Authorization', owner)
        .expect(200);
      expect(none.body.data).toEqual([]);
    });
  });

  describe('scenario 5: dry_run creates no deliveries', () => {
    it('writes no event and no delivery row for a dry-run appointment', async () => {
      const target = await createEndpoint();
      const key = await http()
        .post('/tenant-api-keys')
        .set('Authorization', admin)
        .send({ name: 'Dry', scopes: ['appointments:write'] })
        .expect(201);
      const before = await tenantPrisma.domainEvent.count({
        where: { tenant_id: tenant.tenantId },
      });

      await http()
        .post('/public/v1/appointments?dry_run=true')
        .set('Authorization', `Bearer ${key.body.token}`)
        .send({
          site_id: siteId,
          duration_minutes: 60,
          scheduled_start_at: slotStart(6),
          customer: {
            name: 'Erika Beispiel',
            email: `dry-${randomUUID().slice(0, 8)}@example.com`,
            phone: '+43 660 1234567',
          },
          vehicle: { plate: 'W 99999 X', make: 'Skoda', model: 'Octavia' },
          reported_issue: 'Bremsen quietschen',
        })
        .expect(200);
      await tick();

      expect(
        await tenantPrisma.domainEvent.count({
          where: { tenant_id: tenant.tenantId },
        }),
      ).toBe(before);
      expect(await deliveries(target.id)).toHaveLength(0);
      expect(network.posts).toHaveLength(0);
    });
  });

  describe('anti-criteria', () => {
    it('flag off means no fan-out: no row, no POST, and the event is still replayable', async () => {
      const target = await createEndpoint();
      await setFlag(false);
      const event = await appendEvent();

      await tick();
      await setFlag(true);
      await tick();

      expect(await deliveries(target.id)).toHaveLength(0);
      expect(network.posts).toHaveLength(0);
      const replay = await http()
        .post(`/webhook-endpoints/${target.id}/replay`)
        .set('Authorization', owner)
        .send({ fromSequence: event.sequence.toString() })
        .expect(200);
      expect(replay.body.created).toBe(1);
    });

    it('does not send history from before the endpoint existed', async () => {
      await appendEvent();
      await new Promise((resolve) => setTimeout(resolve, 20));
      const target = await createEndpoint();

      await tick();

      expect(await deliveries(target.id)).toHaveLength(0);
    });

    it('keeps a tenant from receiving another tenant events', async () => {
      const target = await createEndpoint();
      const otherPrisma = createTenantAwarePrisma(prisma, otherTenant.tenantId);
      const otherSite = await resolveTestMainSiteId(
        prisma,
        otherTenant.tenantId,
      );
      await otherPrisma.$transaction((tx) =>
        store.appendInTx(tx, {
          tenantId: otherTenant.tenantId,
          siteId: otherSite,
          entityId: randomUUID(),
          eventType: DOMAIN_EVENT_TYPES.workshopOrderReadyV1,
          occurrenceKey: `other:${randomUUID()}`,
          occurredAt: new Date(),
          traceId: randomUUID(),
          payload: {},
        }),
      );

      await tick();

      expect(await deliveries(target.id)).toHaveLength(0);
      await otherPrisma.domainEvent.deleteMany({});
    });
  });
});
