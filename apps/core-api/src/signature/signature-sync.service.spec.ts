import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest';
import { SignatureProviderError } from './signature-provider.port.js';
import { SignatureSyncService } from './signature-sync.service.js';
import {
  CONNECTION_ID,
  NOW,
  TENANT_ID,
  createFakeProvider,
  createFakeSignatureDb,
  freezeClock,
  makeConnection,
  makeObservation,
  makeRequest,
} from './signature.spec.support.js';

function setup(
  options: {
    connections?: ReturnType<typeof makeConnection>[];
    process?: Mock;
  } = {},
) {
  const connections = options.connections ?? [makeConnection()];
  const db = createFakeSignatureDb({
    requests: [makeRequest({ status: 'SENT' })],
    connections,
  });
  const provider = createFakeProvider();
  const observations = {
    process: options.process ?? vi.fn().mockResolvedValue('APPLIED'),
  };
  const dispatch = { requeueStale: vi.fn().mockResolvedValue(0) };
  const credentials = {
    resolve: vi
      .fn()
      .mockReturnValue({ baseUrl: 'b', userId: 'u', apiKey: 'k' }),
  };
  const health = {
    probeDue: vi.fn().mockResolvedValue(undefined),
    recordSyncSuccess: vi.fn().mockResolvedValue(undefined),
    recordSyncFailure: vi.fn().mockResolvedValue(false),
  };
  const telemetry = { metric: vi.fn(), alert: vi.fn() };
  const service = new SignatureSyncService(
    db.prisma as never,
    {} as never,
    {} as never,
    provider,
    credentials as never,
    observations as never,
    dispatch as never,
    health as never,
    telemetry as never,
  );
  return {
    db,
    provider,
    observations,
    dispatch,
    credentials,
    service,
    health,
    telemetry,
  };
}

describe('SignatureSyncService', () => {
  beforeEach(() => freezeClock());
  afterEach(() => vi.useRealTimers());

  it('processes every pending folder of an active connection and records the run', async () => {
    const { db, provider, observations, dispatch, service } = setup();
    provider.listPendingAcknowledgement.mockResolvedValue([
      makeObservation(),
      makeObservation({ folderId: 'other' }),
    ]);

    await service.syncTenant(TENANT_ID, NOW);

    expect(observations.process).toHaveBeenCalledTimes(2);
    expect(observations.process).toHaveBeenCalledWith(
      expect.objectContaining({ now: NOW }),
    );
    expect(dispatch.requeueStale).toHaveBeenCalledWith(TENANT_ID, NOW);
    const connection = db.prisma.autosignConnection;
    await expect(
      connection.findFirst({ where: { id: CONNECTION_ID } }),
    ).resolves.toMatchObject({ last_sync_at: NOW, last_sync_outcome: 'OK' });
  });

  it('syncs only enabled, unpaused and non-retired connections', async () => {
    const { provider, service } = setup({
      connections: [
        makeConnection({ id: 'disabled', enabled: false }),
        makeConnection({ id: 'paused', paused_at: NOW }),
        makeConnection({ id: 'retired', retired_at: NOW }),
        makeConnection({ id: 'active' }),
      ],
    });
    provider.listPendingAcknowledgement.mockResolvedValue([]);
    await service.syncTenant(TENANT_ID, NOW);
    expect(provider.listPendingAcknowledgement).toHaveBeenCalledTimes(1);
  });

  it('handles at most 50 folders per connection and reports the rest as backlog', async () => {
    const { provider, observations, service } = setup();
    provider.listPendingAcknowledgement.mockResolvedValue(
      Array.from({ length: 73 }, (_, i) =>
        makeObservation({ folderId: `folder-${i}` }),
      ),
    );
    const summary = await service.syncConnection(makeConnection(), NOW);
    expect(observations.process).toHaveBeenCalledTimes(50);
    expect(summary).toMatchObject({ backlog: 23, processed: 50 });
  });

  it('one failing connection is recorded and does not stop the next', async () => {
    const { db, provider, observations, service } = setup({
      connections: [makeConnection({ id: 'a' }), makeConnection({ id: 'b' })],
    });
    provider.listPendingAcknowledgement
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce([makeObservation()]);

    await service.syncTenant(TENANT_ID, NOW);

    expect(observations.process).toHaveBeenCalledTimes(1);
    await expect(
      db.prisma.autosignConnection.findFirst({ where: { id: 'a' } }),
    ).resolves.toMatchObject({ last_sync_outcome: 'ERROR:Error' });
    await expect(
      db.prisma.autosignConnection.findFirst({ where: { id: 'b' } }),
    ).resolves.toMatchObject({ last_sync_outcome: 'OK' });
  });

  it('does nothing for a tenant without connections', async () => {
    const { provider, dispatch, service } = setup({ connections: [] });
    await service.syncTenant(TENANT_ID, NOW);
    expect(provider.listPendingAcknowledgement).not.toHaveBeenCalled();
    expect(dispatch.requeueStale).not.toHaveBeenCalled();
  });

  it('probes paused connections before it syncs, so a resumed one is synced in the same run', async () => {
    const { provider, health, service } = setup();
    provider.listPendingAcknowledgement.mockResolvedValue([]);
    const order: string[] = [];
    health.probeDue.mockImplementation(() => {
      order.push('probe');
      return Promise.resolve();
    });
    provider.listPendingAcknowledgement.mockImplementation(() => {
      order.push('poll');
      return Promise.resolve([]);
    });
    await service.syncTenant(TENANT_ID, NOW);
    expect(health.probeDue).toHaveBeenCalledWith(TENANT_ID, NOW);
    expect(order).toEqual(['probe', 'poll']);
  });

  it('a good run ends the failure streak and reports sync_duration and pending_backlog', async () => {
    const { provider, health, telemetry, service } = setup();
    provider.listPendingAcknowledgement.mockResolvedValue(
      Array.from({ length: 52 }, (_, i) =>
        makeObservation({ folderId: `folder-${i}` }),
      ),
    );
    await service.syncConnection(makeConnection(), NOW);
    expect(health.recordSyncSuccess).toHaveBeenCalledTimes(1);
    expect(telemetry.metric).toHaveBeenCalledWith(
      'pending_backlog',
      CONNECTION_ID,
      2,
    );
    expect(telemetry.metric).toHaveBeenCalledWith(
      'sync_duration',
      CONNECTION_ID,
      expect.any(Number),
    );
  });

  it('a failed run is handed to the health service with the error', async () => {
    const { provider, health, service } = setup();
    const refused = new SignatureProviderError('UNAUTHORIZED', 'HTTP_401', 401);
    provider.listPendingAcknowledgement.mockRejectedValue(refused);
    await service.syncConnection(makeConnection(), NOW);
    expect(health.recordSyncFailure).toHaveBeenCalledWith(
      expect.objectContaining({ id: CONNECTION_ID }),
      refused,
      NOW,
    );
  });
});
