import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignatureDispatchService } from './signature-dispatch.service.js';
import { SignatureSubjectHandlerRegistry } from './signature-subject-handler.js';
import type { SignatureSubjectHandler } from './signature-subject-handler.js';
import { SignatureTransitionService } from './signature-transition.service.js';
import { SignatureProviderError } from './signature-provider.port.js';
import {
  FORBIDDEN_IN_LOGS,
  CONNECTION_ID,
  NOW,
  PDF_BYTES,
  REQUEST_ID,
  TENANT_ID,
  captureLogs,
  createFakeProvider,
  createFakeSignatureDb,
  freezeClock,
  makeConnection,
  makeObservation,
  makeRequest,
} from './signature.spec.support.js';

const SIGNING_URL = 'https://sign.example.test/s/very-secret-token';

function setup(
  options: {
    request?: Parameters<typeof makeRequest>[0];
    connection?: Parameters<typeof makeConnection>[0];
    build?: Awaited<ReturnType<SignatureSubjectHandler['buildDocument']>>;
  } = {},
) {
  const db = createFakeSignatureDb({
    requests: [makeRequest(options.request)],
    connections: [makeConnection(options.connection)],
  });
  const provider = createFakeProvider();
  const handler: SignatureSubjectHandler = {
    kind: 'WORKSHOP_ESTIMATE',
    buildDocument: vi.fn().mockResolvedValue(
      options.build ?? {
        state: 'READY',
        payload: {
          referenceId: 'KV-1',
          name: 'Kostenvoranschlag KV-1',
          initiator: { name: 'Autohaus' },
          signatoryParties: [{ id: 'customer', name: 'Kunde' }],
          documents: [{ id: 'd1', name: 'kva.pdf', file: PDF_BYTES }],
        },
      },
    ),
    applySigned: vi.fn(),
  };
  const registry = new SignatureSubjectHandlerRegistry();
  registry.register(handler);
  const domainEvents = { appendInTx: vi.fn().mockResolvedValue(null) };
  const audit = {
    recordTenantMutation: vi.fn().mockResolvedValue(undefined),
  };
  const transitions = new SignatureTransitionService(
    domainEvents,
    audit as never,
    { getTraceId: () => 'trace-1' } as never,
  );
  const tasks = { enqueue: vi.fn().mockResolvedValue(true) };
  const credentials = {
    resolve: vi.fn().mockReturnValue({
      baseUrl: 'https://autosign.example.test',
      userId: 'acp',
      apiKey: 'key',
    }),
    requireKek: () => Buffer.alloc(32, 7),
  };
  const health = {
    recordProviderFailure: vi.fn().mockResolvedValue(undefined),
  };
  const telemetry = { metric: vi.fn(), alert: vi.fn() };
  const service = new SignatureDispatchService(
    db.prisma as never,
    provider,
    credentials,
    registry,
    transitions,
    tasks as never,
    health as never,
    telemetry as never,
  );
  return {
    db,
    provider,
    handler,
    domainEvents,
    tasks,
    service,
    health,
    telemetry,
  };
}

const unavailable = () =>
  new SignatureProviderError('PROVIDER_UNAVAILABLE', 'HTTP_503', 503);
const notFound = () => new SignatureProviderError('NOT_FOUND', 'HTTP_404', 404);

describe('SignatureDispatchService', () => {
  beforeEach(() => freezeClock());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('link channel: PUT, then pins the returned versionId and stores the signing URL only encrypted', async () => {
    const logs = captureLogs();
    const { db, provider, service, domainEvents } = setup({
      request: { channel: 'LINK_HANDOUT' },
    });
    provider.createRequest.mockResolvedValue({
      versionId: 'v1',
      signingExternalUrl: SIGNING_URL,
    });

    await service.dispatch(REQUEST_ID, TENANT_ID);

    const request = db.request();
    expect(request.status).toBe('SENT');
    expect(request.external_version_id).toBe('v1');
    expect(request.sent_at).toEqual(NOW);
    expect(request.signing_url_envelope).toMatch(/^env1:/);
    expect(request.signing_url_envelope).not.toContain('very-secret-token');
    expect(provider.createRequest).toHaveBeenCalledTimes(1);
    expect(provider.createRequest.mock.calls[0][1].folderId).toBe(REQUEST_ID);
    expect(db.events.map((e) => e.type)).toEqual(['DISPATCHED']);
    expect(JSON.stringify(db.events)).not.toContain('very-secret-token');
    for (const secret of FORBIDDEN_IN_LOGS) {
      expect(logs.text()).not.toContain(secret);
    }
    expect(domainEvents.appendInTx).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventType: 'signature_request.status_changed.v1',
        entityId: REQUEST_ID,
        payload: expect.objectContaining({
          from_status: 'PREPARING',
          to_status: 'SENT',
        }),
      }),
    );
  });

  it('tablet channel: an empty push answer pins the version from the folder info', async () => {
    const { db, provider, service } = setup({
      request: { channel: 'TABLET', target_client_id: 'client-uuid' },
    });
    provider.pushToClient.mockResolvedValue(undefined);
    provider.fetchStatus.mockResolvedValue(
      makeObservation({ status: 'PENDING', signingDetails: [] }),
    );

    await service.dispatch(REQUEST_ID, TENANT_ID);

    expect(provider.pushToClient).toHaveBeenCalledWith(
      expect.anything(),
      'client-uuid',
      expect.objectContaining({ folderId: REQUEST_ID }),
    );
    expect(provider.fetchStatus).toHaveBeenCalledWith(
      expect.anything(),
      REQUEST_ID,
    );
    expect(db.request().status).toBe('SENT');
    expect(db.request().external_version_id).toBe('v1');
    expect(db.request().signing_url_envelope).toBeNull();
  });

  it('tablet channel: uses the connection default for the site when the request names no tablet', async () => {
    const { provider, service } = setup({
      request: { channel: 'TABLET', site_id: 'site-1' },
      connection: { default_client_id_by_site: { 'site-1': 'site-tablet' } },
    });
    provider.pushToClient.mockResolvedValue(undefined);
    provider.fetchStatus.mockResolvedValue(
      makeObservation({ status: 'PENDING' }),
    );
    await service.dispatch(REQUEST_ID, TENANT_ID);
    expect(provider.pushToClient).toHaveBeenCalledWith(
      expect.anything(),
      'site-tablet',
      expect.anything(),
    );
  });

  it('tablet channel without any tablet fails with CLIENT_UNKNOWN and sends nothing', async () => {
    const { db, provider, service } = setup({ request: { channel: 'TABLET' } });
    await service.dispatch(REQUEST_ID, TENANT_ID);
    expect(db.request().status).toBe('FAILED');
    expect(db.request().last_error_type).toBe('CLIENT_UNKNOWN');
    expect(provider.pushToClient).not.toHaveBeenCalled();
  });

  it('an unknown outcome is retried with backoff and never sends a second PUT while the folder exists', async () => {
    const { db, provider, tasks, service } = setup({
      request: { channel: 'LINK_HANDOUT' },
    });
    provider.createRequest.mockRejectedValueOnce(unavailable());

    await service.dispatch(REQUEST_ID, TENANT_ID);

    expect(db.request().status).toBe('PREPARING');
    expect(db.request().dispatch_attempts).toBe(1);
    expect(db.request().last_error_type).toBe('PROVIDER_UNAVAILABLE');
    expect(db.request().next_dispatch_at).toEqual(
      new Date(NOW.getTime() + 30_000),
    );
    expect(tasks.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ delaySeconds: 30 }),
    );

    // The PUT did reach autosign: the next attempt finds the folder and adopts it.
    vi.setSystemTime(new Date(NOW.getTime() + 31_000));
    provider.fetchStatus.mockResolvedValue(
      makeObservation({ status: 'PENDING', signingDetails: [] }),
    );
    await service.dispatch(REQUEST_ID, TENANT_ID);

    expect(provider.createRequest).toHaveBeenCalledTimes(1);
    expect(db.request().status).toBe('SENT');
    expect(db.request().external_version_id).toBe('v1');
    expect(db.events.at(-1)?.details).toMatchObject({ adopted: true });
  });

  it('sends the PUT again only when the folder read answers 404', async () => {
    const { db, provider, service } = setup({
      request: { channel: 'LINK_HANDOUT', dispatch_attempts: 1 },
    });
    provider.fetchStatus.mockRejectedValue(notFound());
    provider.createRequest.mockResolvedValue({
      versionId: 'v9',
      signingExternalUrl: SIGNING_URL,
    });

    await service.dispatch(REQUEST_ID, TENANT_ID);

    expect(provider.fetchStatus).toHaveBeenCalledTimes(1);
    expect(provider.createRequest).toHaveBeenCalledTimes(1);
    expect(db.request().external_version_id).toBe('v9');
  });

  it.each(['CONCURRENT_MODIFICATION', 'ALREADY_SIGNED'] as const)(
    '%s on the PUT is not interpreted: an existing folder is adopted',
    async (type) => {
      const { db, provider, service } = setup({
        request: { channel: 'LINK_HANDOUT' },
      });
      provider.createRequest.mockRejectedValue(
        new SignatureProviderError(type, '3009', 400),
      );
      provider.fetchStatus.mockResolvedValue(makeObservation());

      await service.dispatch(REQUEST_ID, TENANT_ID);

      expect(provider.fetchStatus).toHaveBeenCalledTimes(1);
      expect(db.request().status).toBe('SENT');
    },
  );

  it('3000 with no folder fails as PROVIDER_REJECTED, 3009 with no folder is retried', async () => {
    const signed = setup({ request: { channel: 'LINK_HANDOUT' } });
    signed.provider.createRequest.mockRejectedValue(
      new SignatureProviderError('ALREADY_SIGNED', '3000', 400),
    );
    signed.provider.fetchStatus.mockRejectedValue(notFound());
    await signed.service.dispatch(REQUEST_ID, TENANT_ID);
    expect(signed.db.request().status).toBe('FAILED');
    expect(signed.db.request().last_error_type).toBe('PROVIDER_REJECTED');
    expect(signed.db.request().last_error_code).toBe('3000');

    const concurrent = setup({ request: { channel: 'LINK_HANDOUT' } });
    concurrent.provider.createRequest.mockRejectedValue(
      new SignatureProviderError('CONCURRENT_MODIFICATION', '3009', 400),
    );
    concurrent.provider.fetchStatus.mockRejectedValue(notFound());
    await concurrent.service.dispatch(REQUEST_ID, TENANT_ID);
    expect(concurrent.db.request().status).toBe('PREPARING');
    expect(concurrent.tasks.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        signatureRequestId: REQUEST_ID,
        tenantId: TENANT_ID,
        delaySeconds: 30,
      }),
    );
  });

  it('a terminal provider rejection fails the request with the provider code only', async () => {
    const { db, provider, service } = setup({
      request: { channel: 'LINK_HANDOUT' },
    });
    provider.createRequest.mockRejectedValue(
      new SignatureProviderError('PROVIDER_REJECTED', '1004', 400),
    );
    await service.dispatch(REQUEST_ID, TENANT_ID);
    expect(db.request()).toMatchObject({
      status: 'FAILED',
      last_error_type: 'PROVIDER_REJECTED',
      last_error_code: '1004',
    });
    expect(db.events.at(-1)).toMatchObject({
      type: 'FAILED',
      details: { errorType: 'PROVIDER_REJECTED', errorCode: '1004' },
    });
  });

  it('counts a failed dispatch by code and raises the PROVIDER_REJECTED alert with the provider code only', async () => {
    const { provider, service, telemetry } = setup({
      request: { channel: 'LINK_HANDOUT' },
    });
    provider.createRequest.mockRejectedValue(
      new SignatureProviderError('PROVIDER_REJECTED', '1003', 400),
    );
    await service.dispatch(REQUEST_ID, TENANT_ID);
    expect(telemetry.metric).toHaveBeenCalledWith(
      'dispatch_failures',
      CONNECTION_ID,
      1,
      'PROVIDER_REJECTED',
    );
    expect(telemetry.alert).toHaveBeenCalledWith(
      'PROVIDER_REJECTED',
      CONNECTION_ID,
      '1003',
    );
  });

  it('a 401 on the PUT retries the request and hands the connection to the health service', async () => {
    const { db, provider, service, health } = setup({
      request: { channel: 'LINK_HANDOUT' },
    });
    const refused = new SignatureProviderError('UNAUTHORIZED', 'HTTP_401', 401);
    provider.createRequest.mockRejectedValue(refused);
    await service.dispatch(REQUEST_ID, TENANT_ID);
    expect(db.request().status).toBe('PREPARING');
    expect(health.recordProviderFailure).toHaveBeenCalledWith(
      expect.objectContaining({ id: CONNECTION_ID }),
      refused,
      expect.any(Date),
    );
  });

  it('fails after 8 attempts and after 24 hours', async () => {
    const attempts = setup({
      request: { channel: 'LINK_HANDOUT', dispatch_attempts: 7 },
    });
    attempts.provider.fetchStatus.mockRejectedValue(notFound());
    attempts.provider.createRequest.mockRejectedValue(unavailable());
    await attempts.service.dispatch(REQUEST_ID, TENANT_ID);
    expect(attempts.db.request().status).toBe('FAILED');
    expect(attempts.db.request().last_error_type).toBe('PROVIDER_UNAVAILABLE');

    const old = setup({
      request: {
        channel: 'LINK_HANDOUT',
        created_at: new Date(NOW.getTime() - 25 * 60 * 60 * 1000),
      },
    });
    old.provider.createRequest.mockRejectedValue(unavailable());
    await old.service.dispatch(REQUEST_ID, TENANT_ID);
    expect(old.db.request().status).toBe('FAILED');
  });

  it('waits while the document is not ready and sends nothing', async () => {
    const { db, provider, tasks, service } = setup({
      build: { state: 'NOT_READY' },
    });
    await service.dispatch(REQUEST_ID, TENANT_ID);
    expect(db.request().status).toBe('PREPARING');
    expect(provider.createRequest).not.toHaveBeenCalled();
    expect(tasks.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ delaySeconds: 30 }),
    );
  });

  it('fails a document that cannot be built, is too large, or changed since the request was created', async () => {
    const failed = setup({
      build: { state: 'FAILED', errorCode: 'ESTIMATE_PDF_FAILED' },
    });
    await failed.service.dispatch(REQUEST_ID, TENANT_ID);
    expect(failed.db.request().last_error_type).toBe('ESTIMATE_PDF_FAILED');

    const large = setup({ connection: { max_total_document_megabytes: 0 } });
    await large.service.dispatch(REQUEST_ID, TENANT_ID);
    expect(large.db.request().last_error_type).toBe('DOCUMENT_TOO_LARGE');
    expect(large.provider.createRequest).not.toHaveBeenCalled();
    expect(large.provider.pushToClient).not.toHaveBeenCalled();

    const changed = setup({ request: { document_sha256: 'f'.repeat(64) } });
    await changed.service.dispatch(REQUEST_ID, TENANT_ID);
    expect(changed.db.request().last_error_type).toBe('DOCUMENT_HASH_MISMATCH');
  });

  it('is a no-op for a request that is no longer PREPARING (adopted by the sync) and for a claimed one', async () => {
    const adopted = setup({
      request: { status: 'SENT', external_version_id: 'v1' },
    });
    await adopted.service.dispatch(REQUEST_ID, TENANT_ID);
    expect(adopted.handler.buildDocument).not.toHaveBeenCalled();

    const claimed = setup({
      request: { next_dispatch_at: new Date(NOW.getTime() + 60_000) },
    });
    await claimed.service.dispatch(REQUEST_ID, TENANT_ID);
    expect(claimed.handler.buildDocument).not.toHaveBeenCalled();
  });

  it('a retired, disabled or paused connection does not send; a paused one waits without using an attempt', async () => {
    const retired = setup({ connection: { retired_at: NOW } });
    await retired.service.dispatch(REQUEST_ID, TENANT_ID);
    expect(retired.db.request().status).toBe('FAILED');

    const paused = setup({ connection: { paused_at: NOW } });
    await paused.service.dispatch(REQUEST_ID, TENANT_ID);
    expect(paused.db.request().status).toBe('PREPARING');
    expect(paused.db.request().dispatch_attempts).toBe(0);
    expect(paused.provider.createRequest).not.toHaveBeenCalled();
  });

  it('requeueStale wakes PREPARING requests whose task was lost', async () => {
    const { tasks, service } = setup({
      request: { next_dispatch_at: new Date(NOW.getTime() - 10 * 60_000) },
    });
    expect(await service.requeueStale(TENANT_ID, NOW)).toBe(1);
    expect(tasks.enqueue).toHaveBeenCalledWith({
      signatureRequestId: REQUEST_ID,
      tenantId: TENANT_ID,
    });
  });
});
