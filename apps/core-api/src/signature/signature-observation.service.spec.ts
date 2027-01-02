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
import { SignatureEvidenceService } from './signature-evidence.service.js';
import { SignatureObservationService } from './signature-observation.service.js';
import { SignatureProviderError } from './signature-provider.port.js';
import { SignatureSubjectHandlerRegistry } from './signature-subject-handler.js';
import type { SignatureSubjectHandler } from './signature-subject-handler.js';
import { SignatureTransitionService } from './signature-transition.service.js';
import {
  FORBIDDEN_IN_LOGS,
  NOW,
  PDF_BYTES,
  REQUEST_ID,
  TENANT_ID,
  createFakePdfStorage,
  createFakeProvider,
  captureLogs,
  createFakeSignatureDb,
  createTransitionHarness,
  freezeClock,
  makeConnection,
  makeObservation,
  makeRequest,
} from './signature.spec.support.js';
import type { SignatureProviderConnection } from './signature-provider.port.js';

const credentials: SignatureProviderConnection = {
  baseUrl: 'https://autosign.example.test',
  userId: 'acp',
  apiKey: 'key',
};
const SENT = {
  status: 'SENT' as const,
  external_version_id: 'v1',
  sent_at: new Date('2026-12-18T10:00:05.000Z'),
};

function setup(request: Parameters<typeof makeRequest>[0] = SENT) {
  const connection = makeConnection();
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
    buildDocument: vi.fn(),
    applySigned: vi.fn().mockResolvedValue(undefined),
  };
  const registry = new SignatureSubjectHandlerRegistry();
  registry.register(handler);
  const { transitions, domainEvents } = createTransitionHarness(
    SignatureTransitionService,
  );
  const telemetry = { metric: vi.fn(), alert: vi.fn() };
  const service = new SignatureObservationService(
    db.prisma as never,
    provider,
    registry,
    transitions,
    new SignatureEvidenceService(storage as never, provider),
    telemetry as never,
  );
  const process = (observation = makeObservation(), now = NOW) =>
    service.process({ connection, credentials, observation, now });
  return { db, provider, storage, handler, domainEvents, process, telemetry };
}

const types = (db: ReturnType<typeof setup>['db']) =>
  db.events.map((e) => e.type);

describe('SignatureObservationService', () => {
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

  describe('a signed folder', () => {
    it('stores the evidence, applies the subject once and acknowledges Success', async () => {
      const { db, provider, storage, handler, process, telemetry } = setup();

      await expect(process()).resolves.toBe('APPLIED');
      expect(telemetry.metric).toHaveBeenCalledWith(
        'signed_applied',
        'conn-1',
        1,
      );

      const request = db.request();
      expect(request.status).toBe('SIGNED');
      expect(request.signed_at).toEqual(new Date('2026-12-18T10:05:00.000Z'));
      expect(request.signed_observed_at).toEqual(NOW);
      expect(request.signed_pdf_key).toBe(
        `signatures/${TENANT_ID}/${REQUEST_ID}/signed.pdf`,
      );
      expect(request.evidence_key).toBe(
        `signatures/${TENANT_ID}/${REQUEST_ID}/evidence.json`,
      );
      expect(request.signed_pdf_sha256).toHaveLength(64);
      expect(storage.objects.size).toBe(2);
      expect(provider.downloadSignedDocument).toHaveBeenCalledWith(
        credentials,
        REQUEST_ID,
        'v1',
      );
      expect(handler.applySigned).toHaveBeenCalledTimes(1);
      expect(provider.acknowledge).toHaveBeenCalledWith(
        credentials,
        REQUEST_ID,
        'SUCCESS',
        undefined,
      );
      expect(types(db)).toEqual(
        expect.arrayContaining(['APPLIED', 'OBSERVED', 'EVIDENCE_STORED']),
      );
    });

    it('keeps names, emails, form values and signing URLs out of events, domain events and logs', async () => {
      const logs = captureLogs();
      const { db, domainEvents, process } = setup({
        ...SENT,
        channel: 'LINK_EMAIL',
        signing_url_envelope: 'env1:x:y:z:a:b:c',
      });
      await process(
        makeObservation({
          formFields: [{ key: 'Privacy~Consent', value: 'true' }],
        }),
      );
      const written = JSON.stringify([
        db.events,
        domainEvents.appendInTx.mock.calls,
      ]);
      for (const secret of FORBIDDEN_IN_LOGS) {
        expect(written).not.toContain(secret);
        expect(logs.text()).not.toContain(secret);
      }
      expect(db.request().signing_url_envelope).toBeNull();
    });

    it('chaos: a failed download leaves no APPLIED event; the next run applies it once', async () => {
      const logs = captureLogs();
      const { db, provider, handler, process } = setup();
      provider.downloadSignedDocument.mockRejectedValueOnce(
        new SignatureProviderError('PROVIDER_UNAVAILABLE', 'HTTP_503', 503),
      );

      await expect(process()).resolves.toBe('RETRY');

      for (const secret of FORBIDDEN_IN_LOGS) {
        expect(logs.text()).not.toContain(secret);
      }
      expect(db.request().status).toBe('SENT');
      expect(types(db)).not.toContain('APPLIED');
      expect(handler.applySigned).not.toHaveBeenCalled();
      expect(provider.acknowledge).toHaveBeenCalledWith(
        credentials,
        REQUEST_ID,
        'RECOVERABLE_ERROR',
        'EVIDENCE_DOWNLOAD_FAILED',
      );
      expect(provider.acknowledge).not.toHaveBeenCalledWith(
        credentials,
        REQUEST_ID,
        'SUCCESS',
        expect.anything(),
      );

      await expect(process()).resolves.toBe('APPLIED');
      expect(db.request().status).toBe('SIGNED');
      expect(handler.applySigned).toHaveBeenCalledTimes(1);
      expect(types(db).filter((t) => t === 'APPLIED')).toHaveLength(1);
    });

    it('chaos: a failed commit rolls everything back and acknowledges RecoverableError', async () => {
      const logs = captureLogs();
      const { db, provider, handler, process } = setup();
      handler.applySigned = vi.fn().mockRejectedValueOnce(new Error('boom'));

      await expect(process()).resolves.toBe('RETRY');

      for (const secret of FORBIDDEN_IN_LOGS) {
        expect(logs.text()).not.toContain(secret);
      }

      expect(db.request().status).toBe('SENT');
      expect(types(db)).not.toContain('APPLIED');
      expect(provider.acknowledge).toHaveBeenLastCalledWith(
        credentials,
        REQUEST_ID,
        'RECOVERABLE_ERROR',
        'ACP_APPLY_FAILED',
      );
      await expect(process()).resolves.toBe('APPLIED');
      expect(handler.applySigned).toHaveBeenCalledTimes(2);
      expect(db.request().status).toBe('SIGNED');
    });

    it('a failed acknowledgement after the commit only acknowledges again, with no second domain effect', async () => {
      const logs = captureLogs();
      const { db, provider, handler, process } = setup();
      provider.acknowledge.mockRejectedValueOnce(
        new SignatureProviderError('PROVIDER_UNAVAILABLE', 'HTTP_503', 503),
      );

      await expect(process()).resolves.toBe('APPLIED');
      for (const secret of FORBIDDEN_IN_LOGS) {
        expect(logs.text()).not.toContain(secret);
      }
      expect(db.request().status).toBe('SIGNED');
      expect(db.request().last_ack_status).toBeNull();

      await expect(process()).resolves.toBe('ALREADY_APPLIED');
      expect(handler.applySigned).toHaveBeenCalledTimes(1);
      expect(types(db).filter((t) => t === 'APPLIED')).toHaveLength(1);
      expect(provider.acknowledge).toHaveBeenCalledTimes(2);
      expect(provider.acknowledge).toHaveBeenLastCalledWith(
        credentials,
        REQUEST_ID,
        'SUCCESS',
        undefined,
      );
      expect(db.request().last_ack_status).toBe('SUCCESS');
    });

    it('sync and manual refresh applying the same observation at once: one wins, the other rolls back', async () => {
      const { db, handler, provider, process } = setup();

      const results = await Promise.all([process(), process()]);

      expect([...results].sort()).toEqual(['ALREADY_APPLIED', 'APPLIED']);
      expect(handler.applySigned).toHaveBeenCalledTimes(1);
      expect(types(db).filter((t) => t === 'APPLIED')).toHaveLength(1);
      expect(
        db.events.filter(
          (e) => e.type === 'OBSERVED' && e.to_status === 'SIGNED',
        ),
      ).toHaveLength(1);
      expect(db.request().row_version).toBeGreaterThan(0);
      expect(provider.acknowledge).toHaveBeenCalledTimes(2);
    });
  });

  describe('adopting a request that is still PREPARING', () => {
    it('worker crashed after the PUT, poll says Signed: PREPARING → SENT → SIGNED with the adopted version', async () => {
      const { db, handler, process } = setup({ status: 'PREPARING' });

      await expect(process()).resolves.toBe('APPLIED');

      const request = db.request();
      expect(request.status).toBe('SIGNED');
      expect(request.external_version_id).toBe('v1');
      expect(
        db.events
          .filter((e) => e.type === 'DISPATCHED' || e.to_status != null)
          .map((e) => `${String(e.from_status)}>${String(e.to_status)}`),
      ).toEqual(['PREPARING>SENT', 'SENT>SIGNED']);
      expect(
        db.events.find((e) => e.type === 'DISPATCHED')?.details,
      ).toMatchObject({ adopted: true });
      expect(handler.applySigned).toHaveBeenCalledTimes(1);
    });

    it('a Pending folder adopts the request and is never acknowledged', async () => {
      const { db, provider, process } = setup({ status: 'PREPARING' });

      await expect(
        process(makeObservation({ status: 'PENDING', signingDetails: [] })),
      ).resolves.toBe('PENDING');

      expect(db.request().status).toBe('SENT');
      expect(db.request().external_version_id).toBe('v1');
      expect(db.request().last_observed_at).toEqual(NOW);
      expect(provider.acknowledge).not.toHaveBeenCalled();
    });
  });

  it('a Pending folder is never acknowledged', async () => {
    const { db, provider, process } = setup();
    await expect(
      process(makeObservation({ status: 'PENDING', signingDetails: [] })),
    ).resolves.toBe('PENDING');
    expect(provider.acknowledge).not.toHaveBeenCalled();
    expect(db.request().status).toBe('SENT');
    expect(db.request().last_observed_at).toEqual(NOW);
  });

  describe('trusted signing time', () => {
    it('tablet: a device time after the observation is clamped to it, the raw value is kept', async () => {
      const { db, process } = setup();
      const observation = makeObservation();
      observation.signingDetails[0].clientTime = '2027-02-01T00:00:00.000Z';
      await process(observation);
      expect(db.request().signed_at).toEqual(NOW);
      expect(db.request().signing_client_time).toEqual(
        new Date('2027-02-01T00:00:00.000Z'),
      );
    });

    it('link: a clientTime before sent_at is ignored, signed_observed_at is the signing time', async () => {
      const { db, process } = setup({ ...SENT, channel: 'LINK_EMAIL' });
      const observation = makeObservation();
      observation.signingDetails[0].clientTime = '2026-12-18T09:00:00.000Z';
      await process(observation);
      expect(db.request().signed_at).toEqual(NOW);
      expect(db.request().signed_observed_at).toEqual(NOW);
      expect(db.request().signing_client_time).toEqual(
        new Date('2026-12-18T09:00:00.000Z'),
      );
    });
  });

  describe('status mapping', () => {
    it('PartiallySigned moves SENT → PARTIALLY_SIGNED and is acknowledged Success', async () => {
      const { db, provider, handler, process } = setup();
      await process(makeObservation({ status: 'PARTIALLY_SIGNED' }));
      expect(db.request().status).toBe('PARTIALLY_SIGNED');
      expect(handler.applySigned).not.toHaveBeenCalled();
      expect(provider.downloadSignedDocument).not.toHaveBeenCalled();
      expect(provider.acknowledge).toHaveBeenCalledWith(
        credentials,
        REQUEST_ID,
        'SUCCESS',
        undefined,
      );
    });

    it('then Signed completes it; a stale PartiallySigned snapshot afterwards changes nothing', async () => {
      const { db, handler, process } = setup();
      await process(makeObservation({ status: 'PARTIALLY_SIGNED' }));
      await process(makeObservation({ status: 'SIGNED' }));
      expect(db.request().status).toBe('SIGNED');
      await process(makeObservation({ status: 'PARTIALLY_SIGNED' }));
      expect(db.request().status).toBe('SIGNED');
      expect(handler.applySigned).toHaveBeenCalledTimes(1);
    });

    it('Expired moves to EXPIRED and is acknowledged Success', async () => {
      const { db, provider, process } = setup();
      await process(makeObservation({ status: 'EXPIRED', signingDetails: [] }));
      expect(db.request().status).toBe('EXPIRED');
      expect(db.request().expired_at).toEqual(NOW);
      expect(provider.acknowledge).toHaveBeenCalledWith(
        credentials,
        REQUEST_ID,
        'SUCCESS',
        undefined,
      );
    });

    it.each(['CANCELLED', 'FAILED'] as const)(
      'a signature on a %s request is a late signature: evidence stored, no domain effect, Success',
      async (status) => {
        const { db, provider, handler, storage, process, telemetry } = setup({
          ...SENT,
          status,
        });
        await process();
        expect(telemetry.metric).toHaveBeenCalledWith(
          'late_signatures',
          'conn-1',
          1,
        );
        expect(db.request().status).toBe(status);
        expect(db.request().late_signature_at).toEqual(NOW);
        expect(db.request().signed_at).toBeNull();
        expect(db.request().signed_pdf_key).not.toBeNull();
        expect(storage.objects.size).toBe(2);
        expect(handler.applySigned).not.toHaveBeenCalled();
        expect(types(db)).toContain('LATE_SIGNATURE');
        expect(provider.acknowledge).toHaveBeenCalledWith(
          credentials,
          REQUEST_ID,
          'SUCCESS',
          'superseded in ACP',
        );
      },
    );

    it('a version that differs from the pinned one raises an integrity alert, acknowledges Error and applies nothing', async () => {
      const { db, provider, handler, process, telemetry } = setup();
      await process(
        makeObservation({ version: { id: 'v2', number: 2, time: 't' } }),
      );
      expect(telemetry.metric).toHaveBeenCalledWith(
        'integrity_alerts',
        'conn-1',
        1,
      );
      expect(telemetry.alert).toHaveBeenCalledWith('INTEGRITY_ALERT', 'conn-1');
      expect(db.request().status).toBe('SENT');
      expect(db.request().integrity_alert_at).toEqual(NOW);
      expect(types(db)).toContain('INTEGRITY_ALERT');
      expect(handler.applySigned).not.toHaveBeenCalled();
      expect(provider.downloadSignedDocument).not.toHaveBeenCalled();
      expect(provider.acknowledge).toHaveBeenCalledWith(
        credentials,
        REQUEST_ID,
        'ERROR',
        expect.any(String),
      );
    });
  });

  describe('folders ACP does not own', () => {
    it('a folder unknown to ACP is acknowledged Ignored', async () => {
      const { provider, process } = setup();
      await expect(
        process(makeObservation({ folderId: 'someone-elses-folder' })),
      ).resolves.toBe('IGNORED');
      expect(provider.acknowledge).toHaveBeenCalledWith(
        credentials,
        'someone-elses-folder',
        'IGNORED',
        undefined,
      );
    });

    it('a folder of another connection of the same tenant is skipped without acknowledgement', async () => {
      const { db, provider, process } = setup({
        ...SENT,
        connection_id: 'conn-2',
      });
      await expect(process()).resolves.toBe('OTHER_CONNECTION');
      expect(provider.acknowledge).not.toHaveBeenCalled();
      expect(db.request().status).toBe('SENT');
    });

    it('a pending folder unknown to ACP is left alone', async () => {
      const { provider, process } = setup();
      await expect(
        process(makeObservation({ folderId: 'other', status: 'PENDING' })),
      ).resolves.toBe('PENDING');
      expect(provider.acknowledge).not.toHaveBeenCalled();
    });
  });

  describe('evidence', () => {
    it.each([
      ['not a PDF', Buffer.from('<html>nope</html>')],
      ['empty', Buffer.alloc(0)],
      [
        'over 25 MB',
        Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(26 * 1024 * 1024)]),
      ],
    ])('rejects a download that is %s', async (_name, bytes) => {
      const { db, provider, storage, handler, process } = setup();
      provider.downloadSignedDocument.mockResolvedValue(bytes);
      await expect(process()).resolves.toBe('RETRY');
      expect(storage.objects.size).toBe(0);
      expect(handler.applySigned).not.toHaveBeenCalled();
      expect(db.request().status).toBe('SENT');
      expect(provider.acknowledge).toHaveBeenCalledWith(
        credentials,
        REQUEST_ID,
        'RECOVERABLE_ERROR',
        'EVIDENCE_INVALID',
      );
    });

    it('a retry adopts the objects an earlier attempt wrote instead of overwriting them', async () => {
      const { storage, handler, process } = setup();
      handler.applySigned = vi
        .fn()
        .mockRejectedValueOnce(new Error('commit failed'));
      await process();
      const written = new Map(storage.objects);
      await expect(process()).resolves.toBe('APPLIED');
      expect(storage.objects).toEqual(written);
      expect(storage.readImmutableObjectByKey).toHaveBeenCalledTimes(2);
    });
  });
});
