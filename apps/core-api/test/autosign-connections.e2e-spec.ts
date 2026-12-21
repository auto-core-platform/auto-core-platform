import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import {
  OUTBOUND_NETWORK,
  type OutboundHttpRequest,
} from '../src/common/net/outbound-network.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const PUBLIC_IP = '93.184.216.34';
const BASE_URL = 'https://sign.dealer.test';
const API_KEY = 'sk-live-very-secret-key-123';
const TABLET = '5f1c4d52-8d2a-4a3b-9a55-0d1d3f6a7b01';

/** Replaces DNS and sockets: the e2e proves the settings contract, not the internet. */
const network = {
  status: 200,
  failWith: null as string | null,
  calls: [] as OutboundHttpRequest[],
  resolve: () => Promise.resolve([PUBLIC_IP]),
  post: () => Promise.resolve({ status: 204 }),
  request(req: OutboundHttpRequest) {
    this.calls.push(req);
    if (this.failWith) {
      return Promise.reject(new Error(this.failWith));
    }
    const body =
      this.status === 200
        ? JSON.stringify([
            { id: TABLET, name: 'Tablet Annahme 1', active: true, type: 0 },
            { id: 'a2c4d52d-8d2a-4a3b-9a55-0d1d3f6a7b02', name: 'Tablet Lager', active: false, type: 0 },
          ])
        : '';
    return Promise.resolve({ status: this.status, body: Buffer.from(body) });
  },
};

describe('autosign connections settings (e2e, AUT-2729)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;
  let ownerA: string;
  let adminA: string;
  let techA: string;
  let salesA: string;
  let ownerB: string;
  let entityA: string;
  const originalKey = process.env.SECRET_ENCRYPTION_KEY;
  let seq = 0;

  beforeAll(async () => {
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
    app = await createE2eApp(
      (builder) => builder.overrideProvider(OUTBOUND_NETWORK).useValue(network),
      { productionErrorFilter: true },
    );
    basePrisma = app.get(PrismaService);
    prisma = basePrisma;
    const authService = app.get(AuthService);
    tenantA = await createTestTenant(basePrisma, 'autosign-a');
    tenantB = await createTestTenant(basePrisma, 'autosign-b');
    ownerA = await createMemberBearer(basePrisma, authService, tenantA, 'OWNER');
    adminA = await createMemberBearer(basePrisma, authService, tenantA, 'ADMIN');
    techA = await createMemberBearer(basePrisma, authService, tenantA, 'TECH');
    salesA = await createMemberBearer(basePrisma, authService, tenantA, 'SALES');
    ownerB = await createMemberBearer(basePrisma, authService, tenantB, 'OWNER');
    prisma = createTenantAwarePrisma(basePrisma, tenantA.tenantId);
    entityA = (
      await prisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenantA.tenantId },
        select: { id: true },
      })
    ).id;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenantA.tenantId);
    await cleanupTestTenantGraph(basePrisma, tenantB.tenantId);
    await teardownTestApp(app, basePrisma);
    if (originalKey === undefined) {
      delete process.env.SECRET_ENCRYPTION_KEY;
    } else {
      process.env.SECRET_ENCRYPTION_KEY = originalKey;
    }
  });

  beforeEach(async () => {
    network.status = 200;
    network.failWith = null;
    network.calls = [];
    await prisma.autosignConnection.deleteMany({
      where: { tenant_id: tenantA.tenantId },
    });
  });

  const route = '/api/settings/integrations/autosign/connections';
  const create = (body: Record<string, unknown> = {}, bearer = adminA, key?: string) => {
    const req = request(app.getHttpServer())
      .post(route)
      .set('Authorization', bearer);
    if (key) req.set('Idempotency-Key', key);
    return req.send({
      legalEntityId: entityA,
      baseUrl: BASE_URL,
      apiUserId: 'acp',
      apiKey: API_KEY,
      ...body,
    });
  };

  async function createOk(body: Record<string, unknown> = {}): Promise<{ id: string }> {
    const res = await create(body);
    expect(res.status).toBe(201);
    return res.body as { id: string };
  }

  it('WHEN an admin tests a connection with a valid key THEN it is connected and lists the tablets with the active flag', async () => {
    const { id } = await createOk();
    const res = await request(app.getHttpServer())
      .post(`${route}/${id}/test`)
      .set('Authorization', adminA);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('CONNECTED');
    expect(res.body.clients).toEqual([
      { id: TABLET, name: 'Tablet Annahme 1', active: true, type: 'CLIENT' },
      expect.objectContaining({ name: 'Tablet Lager', active: false }),
    ]);
    const call = network.calls[0];
    expect(call.path).toBe('/api/clients');
    expect(call.headers.authorization).toBe(
      `Basic ${Buffer.from(`acp:${API_KEY}`).toString('base64')}`,
    );
    const clients = await request(app.getHttpServer())
      .get(`${route}/${id}/clients`)
      .set('Authorization', adminA);
    expect(clients.status).toBe(200);
    expect(clients.body.data).toHaveLength(2);
  });

  it('maps a 401 to wrong credentials and a network failure to unreachable', async () => {
    const { id } = await createOk();
    network.status = 401;
    const wrong = await request(app.getHttpServer())
      .post(`${route}/${id}/test`)
      .set('Authorization', ownerA);
    expect(wrong.body).toEqual(
      expect.objectContaining({ status: 'CREDENTIALS_INVALID', clients: [] }),
    );
    network.failWith = 'ECONNREFUSED';
    const down = await request(app.getHttpServer())
      .post(`${route}/${id}/test`)
      .set('Authorization', ownerA);
    expect(down.body.status).toBe('UNREACHABLE');
  });

  it('WHEN the list is loaded THEN neither the response, the audit log nor the row text carries the key or envelope', async () => {
    const { id } = await createOk();
    await request(app.getHttpServer())
      .patch(`${route}/${id}`)
      .set('Authorization', adminA)
      .send({ apiKey: 'sk-rotated-key-456', confirmAvv: true });
    const res = await request(app.getHttpServer())
      .get(route)
      .set('Authorization', adminA);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toEqual(
      expect.objectContaining({ apiKeyStored: true, avvConfirmedAt: expect.any(String) }),
    );
    const text = JSON.stringify(res.body);
    expect(text).not.toContain(API_KEY);
    expect(text).not.toContain('sk-rotated-key-456');
    expect(text.toLowerCase()).not.toContain('envelope');
    expect(Object.keys(res.body.data[0])).not.toContain('apiKey');

    const audits = await prisma.auditLog.findMany({
      where: { tenant_id: tenantA.tenantId, entity_type: 'AutosignConnection', entity_id: id },
    });
    expect(audits.length).toBeGreaterThanOrEqual(2);
    const auditText = JSON.stringify(audits);
    expect(auditText).not.toContain(API_KEY);
    expect(auditText).not.toContain('sk-rotated-key-456');
    expect(auditText).not.toContain('api_key_envelope');
    expect(auditText).toContain('api_key_changed_at');
  });

  it.each([
    ['SALES', () => salesA],
    ['TECH', () => techA],
  ])('WHEN %s calls the settings routes THEN 403', async (_role, bearer) => {
    const { id } = await createOk();
    const calls = [
      () => request(app.getHttpServer()).get(route),
      () => request(app.getHttpServer()).post(route).send({}),
      () => request(app.getHttpServer()).patch(`${route}/${id}`).send({}),
      () => request(app.getHttpServer()).post(`${route}/${id}/test`),
      () => request(app.getHttpServer()).get(`${route}/${id}/clients`),
    ];
    for (const call of calls) {
      const res = await call().set('Authorization', bearer());
      expect(res.status).toBe(403);
    }
  });

  it('WHEN the AVV is not confirmed THEN enabling is refused, and works once it is confirmed', async () => {
    const { id } = await createOk();
    const refused = await request(app.getHttpServer())
      .patch(`${route}/${id}`)
      .set('Authorization', adminA)
      .send({ enabled: true });
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe('AUTOSIGN_AVV_REQUIRED');
    const ok = await request(app.getHttpServer())
      .patch(`${route}/${id}`)
      .set('Authorization', adminA)
      .send({ confirmAvv: true, enabled: true, enabledKinds: ['WORKSHOP_ESTIMATE'] });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual(
      expect.objectContaining({ enabled: true, enabledKinds: ['WORKSHOP_ESTIMATE'] }),
    );
    expect(ok.body.avvConfirmedByEmail).toEqual(expect.any(String));
  });

  it.each(['http://sign.dealer.test', 'https://10.0.0.5', 'https://sign.dealer.test:1090'])(
    'WHEN %s is entered THEN the base URL field is rejected',
    async (baseUrl) => {
      const res = await create({ baseUrl });
      expect(res.status).toBe(400);
      expect(res.body).toEqual(
        expect.objectContaining({ code: 'AUTOSIGN_BASE_URL_NOT_ALLOWED' }),
      );
    },
  );

  it('WHEN tenant B reads, tests or changes the connection of tenant A by id THEN 404', async () => {
    const { id } = await createOk();
    for (const call of [
      () => request(app.getHttpServer()).post(`${route}/${id}/test`),
      () => request(app.getHttpServer()).get(`${route}/${id}/clients`),
      () => request(app.getHttpServer()).patch(`${route}/${id}`).send({ enabled: false }),
    ]) {
      expect((await call().set('Authorization', ownerB)).status).toBe(404);
    }
    const list = await request(app.getHttpServer()).get(route).set('Authorization', ownerB);
    expect(list.body.data).toEqual([]);
    expect(network.calls).toHaveLength(0);
  });

  it('keeps one open connection per legal entity: a second one needs a replacement, which retires the old one', async () => {
    const first = await createOk();
    const clash = await create();
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe('AUTOSIGN_CONNECTION_EXISTS');

    const replaced = await create({ replacesConnectionId: first.id, baseUrl: 'https://other.dealer.test' });
    expect(replaced.status).toBe(201);
    const list = await request(app.getHttpServer()).get(route).set('Authorization', adminA);
    const old = list.body.data.find((c: { id: string }) => c.id === first.id);
    expect(old.retiredAt).toEqual(expect.any(String));
    expect(old.enabled).toBe(false);
    const retiredTest = await request(app.getHttpServer())
      .post(`${route}/${first.id}/test`)
      .set('Authorization', adminA);
    expect(retiredTest.status).toBe(409);
  });

  it('creates one connection for a repeated Idempotency-Key', async () => {
    seq += 1;
    const key = `autosign-create-${seq}-${Date.now()}`;
    const first = await create({}, adminA, key);
    const second = await create({}, adminA, key);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body.id).toBe(first.body.id);
    const count = await prisma.autosignConnection.count({
      where: { tenant_id: tenantA.tenantId },
    });
    expect(count).toBe(1);
    const reused = await create({ apiUserId: 'other' }, adminA, key);
    expect(reused.status).toBe(422);
  });
});
