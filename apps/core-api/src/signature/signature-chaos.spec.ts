import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { SignatureDispatchService } from './signature-dispatch.service.js';
import { SignatureEvidenceService } from './signature-evidence.service.js';
import { SignatureObservationService } from './signature-observation.service.js';
import { SignatureProviderError } from './signature-provider.port.js';
import type { SignatureProviderConnection } from './signature-provider.port.js';
import { SignatureSubjectHandlerRegistry } from './signature-subject-handler.js';
import type { SignatureSubjectHandler } from './signature-subject-handler.js';
import { SignatureSyncService } from './signature-sync.service.js';
import { SignatureTransitionService } from './signature-transition.service.js';
import {
  CONNECTION_ID,
  NOW,
  PDF_BYTES,
  REQUEST_ID,
  TENANT_ID,
  createFakePdfStorage,
  createFakeProvider,
  createFakeSignatureDb,
  createTransitionHarness,
  freezeClock,
  makeConnection,
  makeObservation,
  makeRequest,
} from './signature.spec.support.js';

/**
 * Chaos suite of the autosign integration (ADR-0049 §11, AUT-2738), against a mocked autosign. Every case runs the
 * real observation, evidence, transition, dispatch and sync services over the in-memory signature tables. The
 * handler stands in for the subject (an estimate approval or a consent event): it writes one effect row inside the
 * transaction, and the effect table has no unique key, so a second application would show up as a second row.
 * Every case ends in the same state: exactly one effect, the signature stored, the folder acknowledged Success.
 */
const credentials: SignatureProviderConnection = {
  baseUrl: 'https://autosign.example.test',
  userId: 'acp',
  apiKey: 'key',
};
const unavailable = () =>
  new SignatureProviderError('PROVIDER_UNAVAILABLE', 'HTTP_503', 503);
const timeout = () =>
  new SignatureProviderError('PROVIDER_UNAVAILABLE', 'TIMEOUT', 504);

function harness(
  request: Parameters<typeof makeRequest>[0] = {
    status: 'SENT',
    external_version_id: 'v1',
    sent_at: new Date('2026-12-18T10:00:05.000Z'),
  },
  connection = makeConnection(),
) {
  const db = createFakeSignatureDb({
    requests: [makeRequest(request)],
    connections: [connection],
  });
  const provider = createFakeProvider();
  provider.acknowledge.mockResolvedValue(undefined);
  provider.downloadSignedDocument.mockResolvedValue(PDF_BYTES);
  const storage = createFakePdfStorage();
  const handler: SignatureSubjectHandler = {
    kind: 'WORKSHOP_ESTIMATE',
    buildDocument: vi.fn().mockResolvedValue({
      state: 'READY',
      payload: {
        referenceId: 'KV-1',
        name: 'Kostenvoranschlag KV-1',
        initiator: { name: 'Autohaus' },
        signatoryParties: [{ id: 'customer', name: 'Kunde' }],
        documents: [{ id: 'd1', name: 'kva.pdf', file: PDF_BYTES }],
      },
    }),
    applySigned: vi.fn(async (tx, signed) => {
      await (
        tx as unknown as {
          effect: { create: (a: { data: object }) => Promise<unknown> };
        }
      ).effect.create({ data: { signature_request_id: signed.id } });
    }),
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
  const dispatch = new SignatureDispatchService(
    db.prisma as never,
    provider,
    {
      resolve: () => credentials,
      requireKek: () => Buffer.alloc(32, 7),
    },
    registry,
    transitions,
    { enqueue: vi.fn().mockResolvedValue(true) } as never,
    { recordProviderFailure: vi.fn() } as never,
    telemetry as never,
  );
  const health = {
    probeDue: vi.fn().mockResolvedValue(undefined),
    recordSyncSuccess: vi.fn().mockResolvedValue(undefined),
    recordSyncFailure: vi.fn().mockResolvedValue(false),
  };
  const sync = new SignatureSyncService(
    db.prisma as never,
    {} as never,
    {} as never,
    provider,
    { resolve: () => credentials } as never,
    observations,
    { requeueStale: vi.fn().mockResolvedValue(0) } as never,
    health as never,
    telemetry as never,
  );
  const process = (observation = makeObservation(), now = NOW) =>
    observations.process({
      connection: makeConnection(),
      credentials,
      observation,
      now,
    });
  return { db, provider, handler, dispatch, sync, process };
}

type Harness = ReturnType<typeof harness>;

/** The one outcome every chaos case must reach. */
function expectExactlyOneDomainEffect(h: Harness): void {
  const effects = h.db.effects.filter(
    (e) => e.signature_request_id === REQUEST_ID,
  );
  expect(effects).toHaveLength(1);
  const request = h.db.request();
  expect(request.status).toBe('SIGNED');
  expect(request.signed_pdf_key).not.toBeNull();
  expect(request.evidence_key).not.toBeNull();
  expect(request.last_ack_status).toBe('SUCCESS');
  expect(h.db.events.filter((e) => e.type === 'APPLIED')).toHaveLength(1);
  expect(
    h.db.events.filter(
      (e) => e.type === 'OBSERVED' && e.to_status === 'SIGNED',
    ),
  ).toHaveLength(1);
}

describe('autosign chaos suite', () => {
  const previousBucket = process.env.INVOICE_PDF_BUCKET;
  beforeAll(() => {
    process.env.INVOICE_PDF_BUCKET = 'test-bucket';
  });
  afterAll(() => {
    if (previousBucket === undefined) delete process.env.INVOICE_PDF_BUCKET;
    else process.env.INVOICE_PDF_BUCKET = previousBucket;
  });
  beforeEach(() => freezeClock());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('timeout after the PUT: the retry adopts the folder, sends no second PUT and applies the signature once', async () => {
    const h = harness({ channel: 'LINK_HANDOUT' });
    h.provider.createRequest.mockRejectedValueOnce(timeout());
    await h.dispatch.dispatch(REQUEST_ID, TENANT_ID);
    expect(h.db.request().status).toBe('PREPARING');

    vi.setSystemTime(new Date(NOW.getTime() + 31_000));
    h.provider.fetchStatus.mockResolvedValue(
      makeObservation({ status: 'PENDING', signingDetails: [] }),
    );
    await h.dispatch.dispatch(REQUEST_ID, TENANT_ID);
    expect(h.provider.createRequest).toHaveBeenCalledTimes(1);
    expect(h.db.request().status).toBe('SENT');

    await expect(h.process()).resolves.toBe('APPLIED');
    expectExactlyOneDomainEffect(h);
  });

  it('crash between push and version read: the poll adopts the pinned version and applies the signature once', async () => {
    const h = harness({ status: 'PREPARING', channel: 'TABLET' });
    await expect(h.process()).resolves.toBe('APPLIED');
    expect(h.db.request().external_version_id).toBe('v1');
    expectExactlyOneDomainEffect(h);
  });

  it('download error: nothing is applied, the folder stays pending, the next run applies it once', async () => {
    const h = harness();
    h.provider.downloadSignedDocument.mockRejectedValueOnce(unavailable());
    await expect(h.process()).resolves.toBe('RETRY');
    expect(h.db.effects).toHaveLength(0);
    expect(h.provider.acknowledge).not.toHaveBeenCalledWith(
      credentials,
      REQUEST_ID,
      'SUCCESS',
      expect.anything(),
    );

    await expect(h.process()).resolves.toBe('APPLIED');
    expectExactlyOneDomainEffect(h);
  });

  it('acknowledgement error after the commit: the next poll acknowledges again without a second effect', async () => {
    const h = harness();
    h.provider.acknowledge.mockRejectedValueOnce(unavailable());
    await expect(h.process()).resolves.toBe('APPLIED');
    expect(h.db.effects).toHaveLength(1);
    expect(h.db.request().last_ack_status).toBeNull();

    await expect(h.process()).resolves.toBe('ALREADY_APPLIED');
    expectExactlyOneDomainEffect(h);
  });

  it('duplicate polls of an unchanged folder apply it once', async () => {
    const h = harness();
    const results = [
      await h.process(),
      await h.process(),
      await h.process(makeObservation()),
    ];
    expect(results).toEqual(['APPLIED', 'ALREADY_APPLIED', 'ALREADY_APPLIED']);
    expectExactlyOneDomainEffect(h);
  });

  it('a refresh and the sync cron on the same folder at once: one applies, the other only acknowledges', async () => {
    const h = harness();
    h.provider.listPendingAcknowledgement.mockResolvedValue([
      makeObservation(),
    ]);
    const [refresh] = await Promise.all([
      h.process(),
      h.sync.syncConnection(makeConnection(), NOW),
    ]);
    expect(['APPLIED', 'ALREADY_APPLIED', 'CONFLICT']).toContain(refresh);
    // A conflict is decided by the next poll.
    await h.process();
    expectExactlyOneDomainEffect(h);
  });

  it('connection paused and resumed: nothing is polled while paused, the signature is applied once after the resume', async () => {
    const h = harness(undefined, makeConnection({ paused_at: NOW }));
    h.provider.listPendingAcknowledgement.mockResolvedValue([
      makeObservation(),
    ]);

    await h.sync.syncTenant(TENANT_ID, NOW);
    expect(h.provider.listPendingAcknowledgement).not.toHaveBeenCalled();
    expect(h.db.effects).toHaveLength(0);
    expect(h.db.request().status).toBe('SENT');

    await h.db.prisma.autosignConnection.updateMany({
      where: { id: CONNECTION_ID },
      data: { paused_at: null },
    });
    await h.sync.syncTenant(TENANT_ID, NOW);
    await h.sync.syncTenant(TENANT_ID, NOW);
    expect(h.provider.listPendingAcknowledgement).toHaveBeenCalledTimes(2);
    expectExactlyOneDomainEffect(h);
  });

  it('a signature that arrives while every fault hits in turn is never lost', async () => {
    const h = harness({ status: 'PREPARING', channel: 'TABLET' });
    h.provider.downloadSignedDocument.mockRejectedValueOnce(unavailable());
    h.provider.acknowledge
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(unavailable());
    h.handler.applySigned = vi
      .fn()
      .mockRejectedValueOnce(new Error('commit failed'))
      .mockImplementation(async (tx, signed) => {
        await (
          tx as unknown as {
            effect: { create: (a: { data: object }) => Promise<unknown> };
          }
        ).effect.create({ data: { signature_request_id: signed.id } });
      });

    const outcomes: string[] = [];
    for (let run = 0; run < 5; run += 1) {
      outcomes.push(await h.process());
    }
    expect(outcomes.slice(0, 2)).toEqual(['RETRY', 'RETRY']);
    expect(outcomes.filter((o) => o === 'APPLIED')).toHaveLength(1);
    expectExactlyOneDomainEffect(h);
  });
});
