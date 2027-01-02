import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignatureEvidenceService } from './signature-evidence.service.js';
import { SignatureFolderRefreshService } from './signature-folder-refresh.service.js';
import { SignatureObservationService } from './signature-observation.service.js';
import { SignatureReconcileService } from './signature-reconcile.service.js';
import { SignatureProviderError } from './signature-provider.port.js';
import { SignatureRequestService } from './signature-request.service.js';
import { SignatureSubjectHandlerRegistry } from './signature-subject-handler.js';
import type {
  SignatureRefreshDecision,
  SignatureSubjectHandler,
} from './signature-subject-handler.js';
import { SignatureTransitionService } from './signature-transition.service.js';
import {
  CONNECTION_ID,
  FORBIDDEN_IN_LOGS,
  NOW,
  PDF_BYTES,
  REQUEST_ID,
  TENANT_ID,
  captureLogs,
  createFakePdfStorage,
  createFakeProvider,
  createFakeSignatureDb,
  createTransitionHarness,
  freezeClock,
  makeConnection,
  makeObservation,
  makeRequest,
} from './signature.spec.support.js';

const minutesAgo = (n: number) => new Date(NOW.getTime() - n * 60_000);
const STALE_SENT = {
  status: 'SENT' as const,
  external_version_id: 'v1',
  sent_at: minutesAgo(120),
  last_observed_at: minutesAgo(45),
};

function setup(
  options: {
    request?: Parameters<typeof makeRequest>[0];
    connection?: Parameters<typeof makeConnection>[0];
    decision?: SignatureRefreshDecision;
  } = {},
) {
  const db = createFakeSignatureDb({
    requests: [makeRequest(options.request ?? STALE_SENT)],
    connections: [makeConnection(options.connection)],
  });
  const provider = createFakeProvider();
  provider.acknowledge.mockResolvedValue(undefined);
  provider.downloadSignedDocument.mockResolvedValue(PDF_BYTES);
  const storage = createFakePdfStorage();
  const handler: SignatureSubjectHandler = {
    kind: 'WORKSHOP_ESTIMATE',
    buildDocument: vi.fn(),
    applySigned: vi.fn().mockResolvedValue(undefined),
    afterRefresh: vi
      .fn()
      .mockResolvedValue(options.decision ?? { action: 'KEEP' }),
  };
  const registry = new SignatureSubjectHandlerRegistry();
  registry.register(handler);
  const { transitions } = createTransitionHarness(SignatureTransitionService);
  const telemetry = { metric: vi.fn(), alert: vi.fn() };
  const observations = new SignatureObservationService(
    db.prisma as never,
    provider,
    registry,
    transitions,
    new SignatureEvidenceService(storage as never, provider),
    telemetry as never,
  );
  const requests = new SignatureRequestService(
    db.prisma as never,
    transitions,
    { enqueue: vi.fn() } as never,
    registry,
  );
  const refresher = new SignatureFolderRefreshService(
    db.prisma as never,
    provider,
    observations,
    registry,
    requests,
  );
  const credentials = {
    resolve: vi
      .fn()
      .mockReturnValue({ baseUrl: 'b', userId: 'u', apiKey: 'k' }),
  };
  const health = {
    recordProviderFailure: vi.fn().mockResolvedValue(undefined),
  };
  const service = new SignatureReconcileService(
    db.prisma as never,
    {} as never,
    {} as never,
    credentials as never,
    refresher,
    health as never,
  );
  const run = () =>
    service.reconcileConnection(makeConnection(options.connection), NOW);
  return { db, provider, handler, storage, health, service, run, observations };
}

describe('SignatureReconcileService', () => {
  beforeEach(() => freezeClock());
  afterEach(() => vi.useRealTimers());

  it('WHEN a folder is signed but never appeared in the pending list THEN the reconcile applies it', async () => {
    const { db, provider, handler, run } = setup();
    provider.fetchStatus.mockResolvedValue(makeObservation());

    await expect(run()).resolves.toMatchObject({ checked: 1, failed: 0 });

    expect(provider.fetchStatus).toHaveBeenCalledWith(
      expect.anything(),
      REQUEST_ID,
    );
    expect(db.request().status).toBe('SIGNED');
    expect(handler.applySigned).toHaveBeenCalledTimes(1);
    expect(provider.acknowledge).toHaveBeenCalledWith(
      expect.anything(),
      REQUEST_ID,
      'SUCCESS',
      undefined,
    );
  });

  it('only reads requests that were not observed for 30 minutes', async () => {
    const fresh = setup({
      request: { ...STALE_SENT, last_observed_at: minutesAgo(10) },
    });
    await expect(fresh.run()).resolves.toMatchObject({ checked: 0 });
    expect(fresh.provider.fetchStatus).not.toHaveBeenCalled();

    const never = setup({
      request: { ...STALE_SENT, status: 'PREPARING', last_observed_at: null },
    });
    never.provider.fetchStatus.mockResolvedValue(
      makeObservation({ status: 'PENDING' }),
    );
    await expect(never.run()).resolves.toMatchObject({ checked: 1 });
  });

  it('skips final requests', async () => {
    const { provider, run } = setup({
      request: { ...STALE_SENT, status: 'SIGNED' },
    });
    await run();
    expect(provider.fetchStatus).not.toHaveBeenCalled();
  });

  it('never acknowledges a Pending folder, it only records the observation', async () => {
    const { db, provider, run } = setup();
    provider.fetchStatus.mockResolvedValue(
      makeObservation({ status: 'PENDING', signingDetails: [] }),
    );
    await run();
    expect(provider.acknowledge).not.toHaveBeenCalled();
    expect(db.request().status).toBe('SENT');
    expect(db.request().last_observed_at).toEqual(NOW);
  });

  it('a folder autosign does not know yet is counted, not failed', async () => {
    const { provider, run, db } = setup({
      request: { ...STALE_SENT, status: 'PREPARING', last_observed_at: null },
    });
    provider.fetchStatus.mockRejectedValue(
      new SignatureProviderError('NOT_FOUND', 'HTTP_404', 404),
    );
    await expect(run()).resolves.toMatchObject({ notFound: 1, failed: 0 });
    expect(db.request().status).toBe('PREPARING');
  });

  it('a failed evidence download leaves the request open; the next run applies it once', async () => {
    const { db, provider, handler, run } = setup();
    provider.fetchStatus.mockResolvedValue(makeObservation());
    provider.downloadSignedDocument.mockRejectedValueOnce(
      new SignatureProviderError('PROVIDER_UNAVAILABLE', 'HTTP_503', 503),
    );

    await run();
    expect(db.request().status).toBe('SENT');
    expect(provider.acknowledge).toHaveBeenCalledWith(
      expect.anything(),
      REQUEST_ID,
      'RECOVERABLE_ERROR',
      expect.any(String),
    );

    await run();
    expect(db.request().status).toBe('SIGNED');
    expect(handler.applySigned).toHaveBeenCalledTimes(1);
  });

  it('a version that differs from the pinned one is an integrity alert', async () => {
    const { db, provider, run } = setup();
    provider.fetchStatus.mockResolvedValue(
      makeObservation({ version: { id: 'v2', number: 2, time: 't' } }),
    );
    await run();
    expect(db.request().integrity_alert_at).toEqual(NOW);
    expect(db.request().status).toBe('SENT');
  });

  describe('subject handler hook', () => {
    it('lets the handler cancel a request that is still open (ESTIMATE_EXPIRED)', async () => {
      const { db, provider, handler, run } = setup({
        decision: { action: 'CANCEL', reason: 'ESTIMATE_EXPIRED' },
      });
      provider.fetchStatus.mockResolvedValue(
        makeObservation({ status: 'PENDING', signingDetails: [] }),
      );
      await expect(run()).resolves.toMatchObject({ cancelled: 1 });
      expect(handler.afterRefresh).toHaveBeenCalledTimes(1);
      expect(db.request()).toMatchObject({
        status: 'CANCELLED',
        cancel_reason: 'ESTIMATE_EXPIRED',
      });
      expect(provider.acknowledge).not.toHaveBeenCalled();
    });

    it('a signature made in time wins: the hook is not asked for a signed request', async () => {
      const { db, provider, handler, run } = setup({
        decision: { action: 'CANCEL', reason: 'ESTIMATE_EXPIRED' },
      });
      provider.fetchStatus.mockResolvedValue(makeObservation());
      await run();
      expect(db.request().status).toBe('SIGNED');
      expect(handler.afterRefresh).not.toHaveBeenCalled();
    });

    it('KEEP leaves the request open', async () => {
      const { db, provider, run } = setup();
      provider.fetchStatus.mockResolvedValue(
        makeObservation({ status: 'PENDING', signingDetails: [] }),
      );
      await expect(run()).resolves.toMatchObject({ cancelled: 0 });
      expect(db.request().status).toBe('SENT');
    });
  });

  it('a refused key stops the connection and is reported to the health service', async () => {
    const { provider, health, run } = setup();
    const refused = new SignatureProviderError('UNAUTHORIZED', 'HTTP_401', 401);
    provider.fetchStatus.mockRejectedValue(refused);
    await expect(run()).resolves.toMatchObject({ failed: 1 });
    expect(health.recordProviderFailure).toHaveBeenCalledWith(
      expect.objectContaining({ id: CONNECTION_ID }),
      refused,
      NOW,
    );
  });

  it('reconciles only enabled, unpaused and non-retired connections of the tenant', async () => {
    const { provider, service } = setup({ connection: { paused_at: NOW } });
    provider.fetchStatus.mockResolvedValue(makeObservation());
    await service.reconcileTenant(TENANT_ID, NOW);
    expect(provider.fetchStatus).not.toHaveBeenCalled();
  });

  it('keeps names, emails, form values and URLs out of the logs', async () => {
    const logs = captureLogs();
    const { provider, service } = setup();
    provider.fetchStatus.mockResolvedValue(makeObservation());
    await service.reconcileTenant(TENANT_ID, NOW);
    for (const forbidden of FORBIDDEN_IN_LOGS) {
      expect(logs.text()).not.toContain(forbidden);
    }
  });
});
