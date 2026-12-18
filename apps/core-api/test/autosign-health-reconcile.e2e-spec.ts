import { INestApplication } from '@nestjs/common';
import type { AutosignConnection, SignatureRequest } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { RequestContextService } from '../src/common/services/request-context.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { encryptSecretEnvelope } from '../src/common/crypto/secret-envelope.js';
import {
  SIGNATURE_PROVIDER,
  SignatureProviderError,
  type SignatureFolderObservation,
} from '../src/signature/signature-provider.port.js';
import { SignatureSyncService } from '../src/signature/signature-sync.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const KEK = Buffer.alloc(32, 9);

/** The provider port, replaced: this spec proves ACP's API and health rules, not autosign. */
const provider = {
  listClients: jest.fn(),
  fetchStatus: jest.fn(),
  listPendingAcknowledgement: jest.fn(),
  createRequest: jest.fn(),
  pushToClient: jest.fn(),
  downloadSignedDocument: jest.fn(),
  acknowledge: jest.fn(),
};

const pending = (folderId: string): SignatureFolderObservation => ({
  folderId,
  referenceId: null,
  status: 'PENDING',
  version: { id: 'v1', number: 1, time: new Date(0).toISOString() },
  versions: [],
  signingDetails: [],
  formFields: [],
  acknowledgement: null,
  actionType: null,
});

describe('autosign health, refresh and failed requests (e2e, AUT-2731)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;
  const bearers: Record<string, string> = {};
  let connection: AutosignConnection;
  let siteId: string;
  let customerId: string;
  let estimateId: string;
  let orderId: string;
  let seq = 0;
  const originalKey = process.env.SECRET_ENCRYPTION_KEY;

  beforeAll(async () => {
    process.env.SECRET_ENCRYPTION_KEY = KEK.toString('base64');
    app = await createE2eApp((builder) =>
      builder.overrideProvider(SIGNATURE_PROVIDER).useValue(provider),
    );
    basePrisma = app.get(PrismaService);
    prisma = basePrisma;
    const auth = app.get(AuthService);
    tenantA = await createTestTenant(basePrisma, 'aut2731a');
    tenantB = await createTestTenant(basePrisma, 'aut2731b');
    for (const role of [
      'OWNER',
      'ADMIN',
      'SALES',
      'TECH',
      'ACCOUNTING',
    ] as const) {
      bearers[role] = await createMemberBearer(basePrisma, auth, tenantA, role);
    }
    bearers.OWNER_B = await createMemberBearer(
      basePrisma,
      auth,
      tenantB,
      'OWNER',
    );
    prisma = createTenantAwarePrisma(basePrisma, tenantA.tenantId);
    siteId = await resolveTestMainSiteId(basePrisma, tenantA.tenantId);
    const entity = await prisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId },
    });
    customerId = (
      await prisma.customer.create({
        data: {
          tenant_id: tenantA.tenantId,
          first_name: 'Sample',
          last_name: 'Customer',
          email: `aut2731-${Date.now()}@example.com`,
          type: 'PRIVATE',
        },
      })
    ).id;
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantA.tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2021,
        vin: `AUT2731${Date.now()}`.slice(0, 17),
      },
    });
    orderId = (
      await prisma.workshopOrder.create({
        data: {
          tenant_id: tenantA.tenantId,
          site_id: siteId,
          order_number: `WO-2731-${Date.now()}`,
          vehicle_id: vehicle.id,
          odometer: 1000,
          fuel_level: 50,
        },
      })
    ).id;
    const estimate = await prisma.workshopEstimate.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: siteId,
        workshop_order_id: orderId,
        estimate_number: `KV-2731-${Date.now()}`,
        year: 2026,
      },
    });
    estimateId = estimate.id;
    const connectionId = crypto.randomUUID();
    connection = await prisma.autosignConnection.create({
      data: {
        id: connectionId,
        tenant_id: tenantA.tenantId,
        legal_entity_id: entity.id,
        base_url: 'https://autosign.example.com',
        api_user_id: 'acp',
        api_key_envelope: encryptSecretEnvelope(
          'the-key',
          `autosign-connection:${tenantA.tenantId}:${connectionId}`,
          KEK,
        ),
        enabled: true,
        avv_confirmed_at: new Date(),
        enabled_kinds: ['WORKSHOP_ESTIMATE'],
      },
    });
  });

  afterAll(async () => {
    if (!app) return;
    try {
      await prisma.notificationOutbox.deleteMany({
        where: { tenant_id: tenantA.tenantId },
      });
      if (tenantA) await cleanupTestTenantGraph(basePrisma, tenantA.tenantId);
      if (tenantB) await cleanupTestTenantGraph(basePrisma, tenantB.tenantId);
    } finally {
      await teardownTestApp(app, basePrisma);
      if (originalKey === undefined) delete process.env.SECRET_ENCRYPTION_KEY;
      else process.env.SECRET_ENCRYPTION_KEY = originalKey;
    }
  });

  beforeEach(async () => {
    Object.values(provider).forEach((fn) => fn.mockReset());
    await prisma.autosignConnection.update({
      where: { id: connection.id },
      data: {
        paused_at: null,
        paused_reason: null,
        next_probe_at: null,
        probe_attempts: 0,
        consecutive_sync_failures: 0,
      },
    });
    await prisma.notificationOutbox.deleteMany({
      where: { tenant_id: tenantA.tenantId },
    });
  });

  /** One request per estimate version: open requests are unique per version (data model, AUT-2727). */
  async function seedRequest(
    data: Partial<SignatureRequest> = {},
  ): Promise<SignatureRequest> {
    seq += 1;
    const version = await prisma.workshopEstimateVersion.create({
      data: {
        tenant_id: tenantA.tenantId,
        estimate_id: estimateId,
        version: 100 + seq,
        status: 'SENT',
      },
    });
    const id = crypto.randomUUID();
    return prisma.signatureRequest.create({
      data: {
        id,
        tenant_id: tenantA.tenantId,
        site_id: siteId,
        legal_entity_id: connection.legal_entity_id,
        connection_id: connection.id,
        kind: 'WORKSHOP_ESTIMATE',
        workshop_estimate_version_id: version.id,
        workshop_order_id: orderId,
        customer_id: customerId,
        channel: 'TABLET',
        external_folder_id: id,
        document_sha256: 'a'.repeat(64),
        ...data,
      },
    });
  }

  const syncTenantA = (now: Date) =>
    app
      .get(RequestContextService)
      .runAsWorker(
        tenantA.tenantId,
        () => app.get(SignatureSyncService).syncTenant(tenantA.tenantId, now),
        { workerId: 'autosign-signature-sync' },
      );

  const connectionRow = () =>
    prisma.autosignConnection.findFirstOrThrow({
      where: { id: connection.id },
    });

  describe('pause and auto-resume', () => {
    it('WHEN autosign answers 401 THEN the connection is paused and OWNER/ADMIN get one notice', async () => {
      const now = new Date();
      provider.listPendingAcknowledgement.mockRejectedValue(
        new SignatureProviderError('UNAUTHORIZED', 'HTTP_401', 401),
      );

      await syncTenantA(now);

      const row = await connectionRow();
      expect(row.paused_at).not.toBeNull();
      expect(row.paused_reason).toBe('UNAUTHORIZED');
      expect(row.next_probe_at?.getTime()).toBe(now.getTime() + 5 * 60_000);
      const notices = await prisma.notificationOutbox.findMany({
        where: {
          tenant_id: tenantA.tenantId,
          event_type: 'AUTOSIGN_CONNECTION_PAUSED',
        },
      });
      const admins = await prisma.tenantMember.findMany({
        where: {
          tenant_id: tenantA.tenantId,
          is_active: true,
          role: { in: ['OWNER', 'ADMIN'] },
        },
        select: { user_id: true },
      });
      expect(admins.length).toBeGreaterThan(0);
      expect(notices.map((notice) => notice.recipient_user_id).sort()).toEqual(
        admins.map((admin) => admin.user_id).sort(),
      );
      expect(notices.every((notice) => notice.channel === 'PUSH')).toBe(true);
      expect(notices[0]).toMatchObject({
        recipient_kind: 'INTERNAL_TEAM',
        source_entity_id: connection.id,
      });
      expect(JSON.stringify(notices[0].payload)).not.toContain('the-key');
      const audits = await prisma.auditLog.findMany({
        where: {
          tenant_id: tenantA.tenantId,
          entity_type: 'AutosignConnection',
          entity_id: connection.id,
        },
      });
      expect(JSON.stringify(audits)).toContain('paused_reason');
    });

    it('WHEN a paused connection is probed with 200 THEN it resumes and the next sync runs normally', async () => {
      const pausedAt = new Date(Date.now() - 10 * 60_000);
      await prisma.autosignConnection.update({
        where: { id: connection.id },
        data: {
          paused_at: pausedAt,
          paused_reason: 'UNAUTHORIZED',
          next_probe_at: new Date(pausedAt.getTime() + 5 * 60_000),
        },
      });
      provider.listClients.mockResolvedValue([]);
      provider.listPendingAcknowledgement.mockResolvedValue([]);

      await syncTenantA(new Date());

      expect(provider.listClients).toHaveBeenCalledTimes(1);
      expect(provider.listPendingAcknowledgement).toHaveBeenCalledTimes(1);
      const row = await connectionRow();
      expect(row).toMatchObject({
        paused_at: null,
        paused_reason: null,
        next_probe_at: null,
        last_sync_outcome: 'OK',
      });
      const resumed = await prisma.notificationOutbox.findMany({
        where: {
          tenant_id: tenantA.tenantId,
          event_type: 'AUTOSIGN_CONNECTION_RESUMED',
        },
        select: { recipient_user_id: true, channel: true },
      });
      const admins = await prisma.tenantMember.count({
        where: {
          tenant_id: tenantA.tenantId,
          is_active: true,
          role: { in: ['OWNER', 'ADMIN'] },
        },
      });
      expect(resumed).toHaveLength(admins);
      expect(resumed.every((notice) => notice.channel === 'PUSH')).toBe(true);
    });

    it('WHEN the probe still fails THEN the connection stays paused and the probe backs off', async () => {
      const now = new Date();
      await prisma.autosignConnection.update({
        where: { id: connection.id },
        data: {
          paused_at: new Date(now.getTime() - 6 * 60_000),
          paused_reason: 'SYNC_FAILURES',
          next_probe_at: new Date(now.getTime() - 1000),
        },
      });
      provider.listClients.mockRejectedValue(
        new SignatureProviderError('PROVIDER_UNAVAILABLE', 'HTTP_503', 503),
      );
      await syncTenantA(now);
      const row = await connectionRow();
      expect(row.paused_at).not.toBeNull();
      expect(row.probe_attempts).toBe(1);
      expect(row.next_probe_at?.getTime()).toBe(now.getTime() + 15 * 60_000);
      expect(provider.listPendingAcknowledgement).not.toHaveBeenCalled();
    });
  });

  describe('POST /api/signature-requests/:id/refresh', () => {
    const refresh = (id: string, bearer = bearers.ADMIN) =>
      request(app.getHttpServer())
        .post(`/api/signature-requests/${id}/refresh`)
        .set('Authorization', bearer);

    it('WHEN "Status aktualisieren" fires twice within 30 s THEN the second call is 429', async () => {
      const row = await seedRequest({
        status: 'SENT',
        external_version_id: 'v1',
      });
      provider.fetchStatus.mockResolvedValue(pending(row.external_folder_id));

      const first = await refresh(row.id);
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({
        id: row.id,
        status: 'SENT',
        refreshed: true,
      });

      const second = await refresh(row.id);
      expect(second.status).toBe(429);
      expect(second.body.code).toBe('SIGNATURE_REFRESH_THROTTLED');
      expect(provider.fetchStatus).toHaveBeenCalledTimes(1);
    });

    it.each(['TECH', 'ACCOUNTING'])(
      'WHEN %s refreshes THEN 403 and autosign is not asked',
      async (role) => {
        const row = await seedRequest({
          status: 'SENT',
          external_version_id: 'v1',
        });
        const res = await refresh(row.id, bearers[role]);
        expect(res.status).toBe(403);
        expect(provider.fetchStatus).not.toHaveBeenCalled();
      },
    );

    it('WHEN another tenant refreshes the request by id THEN 404', async () => {
      const row = await seedRequest({
        status: 'SENT',
        external_version_id: 'v1',
      });
      const res = await refresh(row.id, bearers.OWNER_B);
      expect(res.status).toBe(404);
      expect(provider.fetchStatus).not.toHaveBeenCalled();
    });

    it('WHEN the connection is paused THEN 409 and autosign is not asked', async () => {
      const row = await seedRequest({
        status: 'SENT',
        external_version_id: 'v1',
      });
      await prisma.autosignConnection.update({
        where: { id: connection.id },
        data: { paused_at: new Date(), paused_reason: 'UNAUTHORIZED' },
      });
      const res = await refresh(row.id);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('AUTOSIGN_CONNECTION_PAUSED');
      expect(provider.fetchStatus).not.toHaveBeenCalled();
    });
  });

  describe('failed requests', () => {
    const base = () =>
      `/api/settings/integrations/autosign/connections/${connection.id}/failed-requests`;
    const list = (bearer = bearers.ADMIN) =>
      request(app.getHttpServer()).get(base()).set('Authorization', bearer);
    const retry = (id: string, bearer = bearers.ADMIN) =>
      request(app.getHttpServer())
        .post(`${base()}/${id}/retry`)
        .set('Authorization', bearer);

    it('WHEN an ADMIN retries a failed request THEN a new request is created and the old one stays FAILED', async () => {
      const target = await seedRequest({
        status: 'FAILED',
        last_error_type: 'PROVIDER_REJECTED',
        last_error_code: '1004',
      });

      const before = await list();
      expect(before.status).toBe(200);
      expect(before.body.data.map((r: { id: string }) => r.id)).toContain(
        target.id,
      );
      expect(
        before.body.data.find((r: { id: string }) => r.id === target.id),
      ).toMatchObject({
        errorType: 'PROVIDER_REJECTED',
        errorCode: '1004',
      });

      const res = await retry(target.id);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        replacesId: target.id,
        status: 'PREPARING',
      });

      const old = await prisma.signatureRequest.findFirstOrThrow({
        where: { id: target.id },
      });
      expect(old.status).toBe('FAILED');
      const created = await prisma.signatureRequest.findFirstOrThrow({
        where: { id: res.body.id },
      });
      expect(created).toMatchObject({
        status: 'PREPARING',
        replaces_request_id: target.id,
        connection_id: connection.id,
      });

      const again = await retry(target.id);
      expect(again.status).toBe(200);
      expect(again.body.id).toBe(res.body.id);

      const after = await list();
      expect(after.body.data.map((r: { id: string }) => r.id)).not.toContain(
        target.id,
      );
    });

    it('WHEN a request that did not fail is retried THEN 409', async () => {
      const row = await seedRequest({
        status: 'SENT',
        external_version_id: 'v1',
      });
      const res = await retry(row.id);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('SIGNATURE_REQUEST_NOT_FAILED');
    });

    it.each(['SALES', 'TECH', 'ACCOUNTING'])(
      'WHEN %s lists or retries THEN 403',
      async (role) => {
        const row = await seedRequest({
          status: 'SENT',
          external_version_id: 'v1',
        });
        expect((await list(bearers[role])).status).toBe(403);
        expect((await retry(row.id, bearers[role])).status).toBe(403);
      },
    );

    it('WHEN another tenant lists or retries THEN 404', async () => {
      const row = await seedRequest({
        status: 'SENT',
        external_version_id: 'v1',
      });
      expect((await list(bearers.OWNER_B)).status).toBe(404);
      expect((await retry(row.id, bearers.OWNER_B)).status).toBe(404);
    });

    it('lists codes only: no customer, signee or signing URL data', async () => {
      const row = await seedRequest({
        status: 'FAILED',
        last_error_type: 'CLIENT_UNKNOWN',
        signee_name: 'Erika Mustermann',
        signee_email: 'erika@example.test',
        recipient_email: 'kunde@example.test',
      });
      const res = await list();
      const text = JSON.stringify(res.body);
      expect(text).toContain(row.id);
      for (const forbidden of [
        'Mustermann',
        'example.test',
        'signing_url',
        'envelope',
      ]) {
        expect(text).not.toContain(forbidden);
      }
    });
  });
});
