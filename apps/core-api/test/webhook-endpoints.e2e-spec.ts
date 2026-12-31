import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { verifyWebhook } from '../src/public-api/webhooks/standard-webhooks.js';
import {
  OUTBOUND_NETWORK,
  type OutboundNetwork,
  type OutboundPostRequest,
} from '../src/common/net/outbound-network.js';
import {
  decryptSecretEnvelope,
  resolveSecretKek,
} from '../src/common/crypto/secret-envelope.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createSiteMemberBearer,
  createTenantAwarePrisma,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const PUBLIC_IP = '93.184.216.34';
const URL_OK = 'https://hooks.partner.test/in';

/** Replaces real DNS and sockets: the e2e proves policy and signing, not the internet. */
const network = {
  answers: new Map<string, string[]>(),
  status: 204,
  posts: [] as OutboundPostRequest[],
  resolve(hostname: string) {
    return Promise.resolve(this.answers.get(hostname) ?? [PUBLIC_IP]);
  },
  post(req: OutboundPostRequest) {
    this.posts.push(req);
    return Promise.resolve({ status: this.status });
  },
};

function reset() {
  network.answers.clear();
  network.status = 204;
  network.posts = [];
}

describe('Webhook endpoints (e2e, AUT-1156)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;
  let ownerA: string;
  let adminA: string;
  let techA: string;
  let salesA: string;
  let ownerB: string;
  const originalKey = process.env.SECRET_ENCRYPTION_KEY;

  beforeAll(async () => {
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(OUTBOUND_NETWORK)
      .useValue(network)
      .compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    prisma = app.get(PrismaService);
    const authService = app.get(AuthService);

    tenantA = await createTestTenant(prisma, 'webhooks-a');
    tenantB = await createTestTenant(prisma, 'webhooks-b');
    const siteA = await resolveTestMainSiteId(prisma, tenantA.tenantId);
    const siteB = await resolveTestMainSiteId(prisma, tenantB.tenantId);
    ownerA = await createSiteMemberBearer(
      prisma,
      authService,
      tenantA,
      'OWNER',
      siteA,
    );
    adminA = await createSiteMemberBearer(
      prisma,
      authService,
      tenantA,
      'ADMIN',
      siteA,
    );
    techA = await createMemberBearer(prisma, authService, tenantA, 'TECH');
    salesA = await createMemberBearer(prisma, authService, tenantA, 'SALES');
    ownerB = await createSiteMemberBearer(
      prisma,
      authService,
      tenantB,
      'OWNER',
      siteB,
    );
    await setFlag(tenantA, true);
    await setFlag(tenantB, true);
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenantA.tenantId);
    await cleanupTestTenantGraph(prisma, tenantB.tenantId);
    await teardownTestApp(app, prisma);
    if (originalKey === undefined) {
      delete process.env.SECRET_ENCRYPTION_KEY;
    } else {
      process.env.SECRET_ENCRYPTION_KEY = originalKey;
    }
  });

  beforeEach(reset);

  function setFlag(tenant: TestTenantResult, enabled: boolean) {
    return prisma.tenant.update({
      where: { id: tenant.tenantId },
      data: { public_api_write_enabled: enabled },
    });
  }

  async function create(bearer = ownerA, url = URL_OK, name = 'Partner hook') {
    const res = await request(app.getHttpServer())
      .post('/webhook-endpoints')
      .set('Authorization', bearer)
      .send({ name, url });
    return res;
  }

  async function createOk(bearer = ownerA, url = URL_OK) {
    const res = await create(bearer, url);
    expect(res.status).toBe(201);
    return res.body as { id: string; secret: string };
  }

  /** Expects `status` and `code` from rotate and test ping alike. */
  async function expectActionsAnswer(id: string, status: number, code: string) {
    for (const action of ['rotate', 'test-ping']) {
      const res = await request(app.getHttpServer())
        .post(`/webhook-endpoints/${id}/${action}`)
        .set('Authorization', ownerA);
      expect(res.status).toBe(status);
      expect(res.body.code).toBe(code);
    }
  }

  const pingReq = (id: string, bearer = ownerA) =>
    request(app.getHttpServer())
      .post(`/webhook-endpoints/${id}/test-ping`)
      .set('Authorization', bearer);

  async function expireGracePeriod(id: string) {
    await createTenantAwarePrisma(
      prisma,
      tenantA.tenantId,
    ).webhookEndpoint.updateMany({
      where: { id },
      data: { previous_secret_expires_at: new Date(Date.now() - 1000) },
    });
  }

  function lastPost(): OutboundPostRequest {
    return network.posts[network.posts.length - 1];
  }

  describe('scenario 1: create shows the secret once, stores an envelope, signs a test ping', () => {
    it('returns the secret once and stores neither plaintext nor a hash', async () => {
      const created = await create();

      expect(created.status).toBe(201);
      expect(created.body.secret).toMatch(/^whsec_[A-Za-z0-9+/]+=*$/);
      expect(created.body.status).toBe('ACTIVE');
      expect(created.body.enabled).toBe(true);

      const row = await createTenantAwarePrisma(
        prisma,
        tenantA.tenantId,
      ).webhookEndpoint.findFirstOrThrow({
        where: { id: created.body.id },
      });
      const stored = row.secret_current_envelope;
      expect(stored).not.toContain(created.body.secret);
      expect(stored).not.toContain(created.body.secret.slice('whsec_'.length));
      expect(stored).not.toMatch(/^\$(2[aby]|argon2)|^[0-9a-f]{64}$/);

      // Anti-criterion: the stored material still decrypts to the shown secret, so it can sign.
      const kek = resolveSecretKek() as Buffer;
      expect(
        decryptSecretEnvelope(
          stored,
          `webhook-endpoint:${tenantA.tenantId}:${created.body.id}`,
          kek,
        ),
      ).toBe(created.body.secret);

      const list = await request(app.getHttpServer())
        .get('/webhook-endpoints')
        .set('Authorization', ownerA)
        .expect(200);
      const text = JSON.stringify(list.body);
      expect(text).not.toContain(created.body.secret);
      expect(text).not.toContain(stored);
      expect(text).not.toContain('envelope');
      expect(text).not.toContain('"secret"');
    });

    it('keeps the secret and envelope out of the audit entry', async () => {
      const { id, secret } = await createOk();
      const entries = await createTenantAwarePrisma(
        prisma,
        tenantA.tenantId,
      ).auditLog.findMany({
        where: { entity_type: 'WebhookEndpoint', entity_id: id },
      });
      expect(entries).toHaveLength(1);
      const payload = JSON.stringify(entries[0]);
      expect(payload).not.toContain(secret);
      expect(payload).not.toContain('env1:');
    });

    it('signs a test ping with the stored secret and delivers it to the pinned IP', async () => {
      const { id, secret } = await createOk();

      const res = await pingReq(id).expect(200);

      expect(res.body).toEqual({
        delivered: true,
        outcome: 'DELIVERED',
        statusCode: 204,
      });
      const sent = lastPost();
      expect(sent.address).toBe(PUBLIC_IP);
      expect(sent.hostname).toBe('hooks.partner.test');
      expect(JSON.parse(sent.body)).toMatchObject({
        type: 'webhook.test',
        data: { endpointId: id },
      });
      expect(verifyWebhook([secret], sent.headers, sent.body, new Date())).toBe(
        true,
      );
    });

    it('lets an ADMIN create too', async () => {
      await createOk(adminA);
    });
  });

  describe('scenario 2: SSRF and redirects', () => {
    it.each([
      'http://hooks.partner.test/in',
      'http://127.0.0.1/',
      'https://127.0.0.1/',
      'https://169.254.169.254/latest/meta-data',
      'https://[fd00:ec2::254]/',
      'https://10.0.0.5/',
      'https://hooks.partner.test:8443/',
    ])('refuses to register %s', async (url) => {
      const res = await create(ownerA, url);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('WEBHOOK_URL_NOT_ALLOWED');
      expect(network.posts).toHaveLength(0);
    });

    it('refuses to send when the host resolves to a private or metadata address', async () => {
      const { id } = await createOk(ownerA, 'https://rebind.partner.test/in');
      network.answers.set('rebind.partner.test', ['169.254.169.254']);

      const res = await pingReq(id).expect(200);

      expect(res.body).toEqual({
        delivered: false,
        outcome: 'BLOCKED_TARGET',
        statusCode: null,
      });
      expect(network.posts).toHaveLength(0);
    });

    it('does not follow a redirect to a private address and delivers nothing further', async () => {
      const { id } = await createOk();
      network.status = 302;

      const res = await pingReq(id).expect(200);

      expect(res.body).toEqual({
        delivered: false,
        outcome: 'REDIRECT_NOT_FOLLOWED',
        statusCode: 302,
      });
      expect(network.posts).toHaveLength(1);
    });
  });

  describe('scenario 3: rotation accepts either secret', () => {
    it('signs with the new and the previous secret during the grace period', async () => {
      const created = await createOk();
      const rotated = await request(app.getHttpServer())
        .post(`/webhook-endpoints/${created.id}/rotate`)
        .set('Authorization', ownerA)
        .expect(201);

      expect(rotated.body.secret).toMatch(/^whsec_/);
      expect(rotated.body.secret).not.toBe(created.secret);
      expect(rotated.body.previousSecretActive).toBe(true);

      await pingReq(created.id).expect(200);
      const sent = lastPost();
      const now = new Date();
      expect(
        verifyWebhook([created.secret], sent.headers, sent.body, now),
      ).toBe(true);
      expect(
        verifyWebhook([rotated.body.secret], sent.headers, sent.body, now),
      ).toBe(true);
      const tooLate = new Date(now.getTime() + 6 * 60 * 1000);
      expect(
        verifyWebhook([rotated.body.secret], sent.headers, sent.body, tooLate),
      ).toBe(false);
    });

    it('stops signing with the previous secret once its grace period is over', async () => {
      const created = await createOk();
      await request(app.getHttpServer())
        .post(`/webhook-endpoints/${created.id}/rotate`)
        .set('Authorization', ownerA)
        .expect(201);
      await expireGracePeriod(created.id);

      await pingReq(created.id).expect(200);

      expect(lastPost().headers['webhook-signature'].split(' ')).toHaveLength(
        1,
      );
    });
  });

  describe('AUT-3514: rotating again inside the grace period', () => {
    const rotate = (id: string, body?: object) =>
      request(app.getHttpServer())
        .post(`/webhook-endpoints/${id}/rotate`)
        .set('Authorization', ownerA)
        .send(body);

    /** Which of the given secrets a fresh test ping verifies against. */
    async function verifiedBy(id: string, secrets: string[]) {
      await pingReq(id).expect(200);
      const sent = lastPost();
      return secrets.map((secret) =>
        verifyWebhook([secret], sent.headers, sent.body, new Date()),
      );
    }

    it('keeps the used secret signing after one rotation and refuses a second one with 409', async () => {
      const created = await createOk();
      const first = await rotate(created.id).expect(201);
      const until = Date.parse(first.body.previousSecretExpiresAt);
      expect(until - Date.parse(first.body.secretRotatedAt)).toBe(
        24 * 60 * 60 * 1000,
      );
      expect(
        await verifiedBy(created.id, [created.secret, first.body.secret]),
      ).toEqual([true, true]);

      for (const body of [undefined, { invalidatePreviousSecret: false }]) {
        const denied = await rotate(created.id, body).expect(409);
        expect(denied.body.code).toBe('WEBHOOK_SECRET_LIMIT_REACHED');
        expect(denied.body.secret).toBeUndefined();
      }
      expect(
        await verifiedBy(created.id, [created.secret, first.body.secret]),
      ).toEqual([true, true]);
    });

    it('drops the oldest secret after a confirmed second rotation', async () => {
      const created = await createOk();
      const first = await rotate(created.id).expect(201);
      const second = await rotate(created.id, {
        invalidatePreviousSecret: true,
      }).expect(201);

      expect(
        await verifiedBy(created.id, [
          created.secret,
          first.body.secret,
          second.body.secret,
        ]),
      ).toEqual([false, true, true]);
    });

    it('lets only one of two parallel unconfirmed rotations through', async () => {
      const created = await createOk();

      const results = await Promise.all([
        rotate(created.id),
        rotate(created.id),
      ]);

      expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
      const winner = results.find((res) => res.status === 201)!;
      expect(
        await verifiedBy(created.id, [created.secret, winner.body.secret]),
      ).toEqual([true, true]);
    });

    it('needs no confirmation once the grace period is over', async () => {
      const created = await createOk();
      await rotate(created.id).expect(201);
      await expireGracePeriod(created.id);

      await rotate(created.id).expect(201);
    });
  });

  describe('scenario 4: flag public_api_write off', () => {
    it('denies create, rotate and test ping, but still lists and revokes', async () => {
      const { id } = await createOk();
      await setFlag(tenantA, false);
      try {
        const denied = await create();
        expect(denied.status).toBe(403);
        expect(denied.body.code).toBe('PUBLIC_API_WRITE_DISABLED');
        await expectActionsAnswer(id, 403, 'PUBLIC_API_WRITE_DISABLED');
        expect(network.posts).toHaveLength(0);
        await request(app.getHttpServer())
          .get('/webhook-endpoints')
          .set('Authorization', ownerA)
          .expect(200);
        await request(app.getHttpServer())
          .post(`/webhook-endpoints/${id}/revoke`)
          .set('Authorization', ownerA)
          .expect(200);
      } finally {
        await setFlag(tenantA, true);
      }
    });

    it('defaults the flag to off for new tenants', async () => {
      const column = await prisma.$queryRaw<{ column_default: string }[]>`
        SELECT column_default FROM information_schema.columns
        WHERE table_name = 'tenants' AND column_name = 'public_api_write_enabled'`;
      expect(column[0].column_default).toBe('false');
    });
  });

  describe('scenario 5: role matrix', () => {
    it.each([
      ['TECH', () => techA],
      ['SALES', () => salesA],
    ])('answers 403 on every route for %s', async (_role, bearer) => {
      const { id } = await createOk();
      const server = app.getHttpServer();
      const calls = [
        () => request(server).get('/webhook-endpoints'),
        () => request(server).get('/webhook-event-types'),
        () =>
          request(server)
            .post('/webhook-endpoints')
            .send({ name: 'x', url: URL_OK }),
        () => request(server).post(`/webhook-endpoints/${id}/rotate`),
        () => request(server).post(`/webhook-endpoints/${id}/test-ping`),
        () => request(server).post(`/webhook-endpoints/${id}/revoke`),
      ];
      for (const call of calls) {
        await call().set('Authorization', bearer()).expect(403);
      }
      expect(network.posts).toHaveLength(0);
    });

    it('answers 401 without a session', async () => {
      await request(app.getHttpServer()).get('/webhook-endpoints').expect(401);
    });
  });

  describe('anti-criterion: tenant isolation', () => {
    it('hides endpoints of tenant A from tenant B and rejects cross-tenant actions', async () => {
      const { id, secret } = await createOk();

      const list = await request(app.getHttpServer())
        .get('/webhook-endpoints')
        .set('Authorization', ownerB)
        .expect(200);
      expect(JSON.stringify(list.body)).not.toContain(id);
      expect(JSON.stringify(list.body)).not.toContain(secret);

      for (const path of ['rotate', 'test-ping', 'revoke']) {
        await request(app.getHttpServer())
          .post(`/webhook-endpoints/${id}/${path}`)
          .set('Authorization', ownerB)
          .expect(404);
      }
      expect(network.posts).toHaveLength(0);
      const still = await createTenantAwarePrisma(
        prisma,
        tenantA.tenantId,
      ).webhookEndpoint.findFirstOrThrow({
        where: { id },
      });
      expect(still.revoked_at).toBeNull();
    });
  });

  describe('a manager without access to every site (S18)', () => {
    it('may not create, rotate, ping, enable or replay', async () => {
      const { id } = await createOk();
      const db = createTenantAwarePrisma(prisma, tenantA.tenantId);
      const main = await db.site.findFirstOrThrow({
        where: { tenant_id: tenantA.tenantId, code: 'MAIN' },
      });
      const second = await db.site.create({
        data: {
          tenant_id: tenantA.tenantId,
          legal_entity_id: main.legal_entity_id,
          name: 'Second site',
          code: 'HOOK-SITE2',
        },
      });
      const endpoints = () =>
        db.webhookEndpoint.count({ where: { tenant_id: tenantA.tenantId } });
      const before = await endpoints();
      try {
        const answers = [await create()];
        for (const [action, body] of [
          ['rotate', {}],
          ['test-ping', {}],
          ['enable', {}],
          ['replay', { fromSequence: '0' }],
        ] as const) {
          answers.push(
            await request(app.getHttpServer())
              .post(`/webhook-endpoints/${id}/${action}`)
              .set('Authorization', ownerA)
              .send(body),
          );
        }

        expect(answers.map((res) => [res.status, res.body.code])).toEqual(
          Array(5).fill([403, 'ALL_SITES_ACCESS_REQUIRED']),
        );
        expect(await endpoints()).toBe(before);
        expect(network.posts).toHaveLength(0);
      } finally {
        await db.site.delete({ where: { id: second.id } });
      }
      await pingReq(id).expect(200);
    });
  });

  describe('revoke', () => {
    it('revokes idempotently, then blocks rotate and test ping', async () => {
      const { id } = await createOk();

      const first = await request(app.getHttpServer())
        .post(`/webhook-endpoints/${id}/revoke`)
        .set('Authorization', ownerA)
        .expect(200);
      expect(first.body.status).toBe('REVOKED');
      expect(first.body.enabled).toBe(false);
      const again = await request(app.getHttpServer())
        .post(`/webhook-endpoints/${id}/revoke`)
        .set('Authorization', ownerA)
        .expect(200);
      expect(again.body.revokedAt).toBe(first.body.revokedAt);

      await expectActionsAnswer(id, 409, 'WEBHOOK_ENDPOINT_REVOKED');
      expect(network.posts).toHaveLength(0);
    });
  });

  describe('validation', () => {
    it('rejects a missing name and malformed event filters', async () => {
      await request(app.getHttpServer())
        .post('/webhook-endpoints')
        .set('Authorization', ownerA)
        .send({ url: URL_OK })
        .expect(400);
      await request(app.getHttpServer())
        .post('/webhook-endpoints')
        .set('Authorization', ownerA)
        .send({ name: 'x', url: URL_OK, eventTypes: ['Bad Type!'] })
        .expect(400);
    });

    it.each([['apointment.created'], ['appointment.created'], ['invoice.*']])(
      'refuses the unknown event type %s with its own code',
      async (type) => {
        const res = await request(app.getHttpServer())
          .post('/webhook-endpoints')
          .set('Authorization', ownerA)
          .send({ name: 'x', url: URL_OK, eventTypes: [type] })
          .expect(400);
        expect(res.body.code).toBe('WEBHOOK_EVENT_TYPE_UNKNOWN');
      },
    );

    it('serves the event type catalog to admins', async () => {
      const res = await request(app.getHttpServer())
        .get('/webhook-event-types')
        .set('Authorization', adminA)
        .expect(200);
      expect(res.body.data.map((e: { type: string }) => e.type)).toEqual([
        'workshop_order.scheduled.v1',
        'workshop_estimate.decided.v1',
        'workshop_order.ready.v1',
        'workshop_order.status_changed.v1',
        'workshop_order.rescheduled.v1',
        'workshop_order.cancelled.v1',
        'signature_request.status_changed.v1',
        'customer_privacy_declaration.signed.v1',
      ]);
    });

    it('marks stored endpoints with unknown types in the list', async () => {
      const { id } = await createOk(ownerA);
      await prisma.$executeRaw`
        UPDATE webhook_endpoints
        SET event_types = ARRAY['apointment.created', 'workshop_order.ready.v1']
        WHERE id = ${id} AND tenant_id = ${tenantA.tenantId}`;
      const res = await request(app.getHttpServer())
        .get('/webhook-endpoints')
        .set('Authorization', ownerA)
        .expect(200);
      const row = res.body.data.find((e: { id: string }) => e.id === id);
      expect(row.unknownEventTypes).toEqual(['apointment.created']);
    });

    it('stores event filters and lists an empty state', async () => {
      const res = await request(app.getHttpServer())
        .post('/webhook-endpoints')
        .set('Authorization', ownerB)
        .send({
          name: 'Filtered',
          url: URL_OK,
          eventTypes: ['workshop_order.ready.v1', 'workshop_estimate.*'],
        })
        .expect(201);
      expect(res.body.eventTypes).toEqual([
        'workshop_order.ready.v1',
        'workshop_estimate.*',
      ]);
      expect(res.body.unknownEventTypes).toEqual([]);

      const tenantC = await createTestTenant(prisma, 'webhooks-c');
      try {
        const bearer = await createSiteMemberBearer(
          prisma,
          app.get(AuthService),
          tenantC,
          'OWNER',
          await resolveTestMainSiteId(prisma, tenantC.tenantId),
        );
        const empty = await request(app.getHttpServer())
          .get('/webhook-endpoints')
          .set('Authorization', bearer)
          .expect(200);
        expect(empty.body).toEqual({ data: [] });
      } finally {
        await cleanupTestTenantGraph(prisma, tenantC.tenantId);
      }
    });
  });
});
