import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  SignatureFolderObservation,
  SignatureProviderConnection,
} from './signature-provider.port.js';
import { SignatureSyncService } from './signature-sync.service.js';
import { SYNC_MAX_FOLDERS_PER_CONNECTION } from './signature-status.js';
import {
  NOW,
  TENANT_ID,
  createFakeProvider,
  createFakeSignatureDb,
  freezeClock,
  makeConnection,
  makeObservation,
} from './signature.spec.support.js';

/**
 * Load test of the sync run (ADR-0049 §5.2, §11, AUT-2738): more than 50 pending folders per connection, the limit of
 * 50 per run, and a `pending_backlog` metric that rises while folders arrive faster than a run takes them and falls
 * back to zero when they stop. Acknowledging a folder removes it from the mocked pending list, like autosign does.
 */
function setup(connectionIds: string[]) {
  const db = createFakeSignatureDb({
    connections: connectionIds.map((id) => makeConnection({ id })),
  });
  const provider = createFakeProvider();
  const pending = new Map<string, SignatureFolderObservation[]>(
    connectionIds.map((id) => [id, []]),
  );
  // The fake credentials carry the connection id as user id, so the mocked autosign answers per connection.
  provider.listPendingAcknowledgement.mockImplementation((creds) =>
    Promise.resolve([...(pending.get(creds.userId) ?? [])]),
  );
  const observations = {
    process: vi.fn(
      (input: {
        connection: { id: string };
        observation: SignatureFolderObservation;
      }) => {
        const list = pending.get(input.connection.id) ?? [];
        pending.set(
          input.connection.id,
          list.filter((o) => o.folderId !== input.observation.folderId),
        );
        return Promise.resolve('APPLIED' as const);
      },
    ),
  };
  const telemetry = { metric: vi.fn(), alert: vi.fn() };
  const service = new SignatureSyncService(
    db.prisma as never,
    {} as never,
    {} as never,
    provider,
    {
      resolve: (c: { id: string }): SignatureProviderConnection => ({
        baseUrl: 'https://autosign.example.test',
        userId: c.id,
        apiKey: 'key',
      }),
    } as never,
    observations as never,
    { requeueStale: vi.fn().mockResolvedValue(0) } as never,
    {
      probeDue: vi.fn().mockResolvedValue(undefined),
      recordSyncSuccess: vi.fn().mockResolvedValue(undefined),
      recordSyncFailure: vi.fn().mockResolvedValue(false),
    } as never,
    telemetry as never,
  );
  const arrive = (connectionId: string, count: number, tag: string) => {
    const list = pending.get(connectionId) ?? [];
    for (let i = 0; i < count; i += 1) {
      list.push(makeObservation({ folderId: `${connectionId}-${tag}-${i}` }));
    }
    pending.set(connectionId, list);
  };
  const backlogOf = (connectionId: string) =>
    telemetry.metric.mock.calls
      .filter(
        (call) => call[0] === 'pending_backlog' && call[1] === connectionId,
      )
      .map((call) => call[2] as number);
  return { db, observations, service, arrive, backlogOf, pending };
}

describe('autosign sync load', () => {
  beforeEach(() => freezeClock());
  afterEach(() => vi.useRealTimers());

  it('WHEN 120 folders are pending on one connection THEN each run takes 50 and the backlog falls 70, 20, 0', async () => {
    const { service, arrive, backlogOf, observations } = setup(['conn-a']);
    arrive('conn-a', 120, 'first');

    for (let run = 0; run < 3; run += 1) {
      await service.syncTenant(TENANT_ID, NOW);
    }

    expect(backlogOf('conn-a')).toEqual([70, 20, 0]);
    expect(observations.process).toHaveBeenCalledTimes(120);
  });

  it('never takes more than the limit in one run, however many are pending', async () => {
    const { service, arrive, observations } = setup(['conn-a']);
    arrive('conn-a', 500, 'burst');

    await service.syncTenant(TENANT_ID, NOW);

    expect(observations.process).toHaveBeenCalledTimes(
      SYNC_MAX_FOLDERS_PER_CONNECTION,
    );
  });

  it('the backlog rises while folders arrive faster than a run takes them, and falls when they stop', async () => {
    const { service, arrive, backlogOf } = setup(['conn-a']);

    arrive('conn-a', 60, 'wave-1');
    await service.syncTenant(TENANT_ID, NOW);
    arrive('conn-a', 90, 'wave-2');
    await service.syncTenant(TENANT_ID, NOW);
    arrive('conn-a', 100, 'wave-3');
    await service.syncTenant(TENANT_ID, NOW);
    for (let run = 0; run < 3; run += 1) {
      await service.syncTenant(TENANT_ID, NOW);
    }

    const series = backlogOf('conn-a');
    expect(series).toEqual([10, 50, 100, 50, 0, 0]);
    expect(series[1]).toBeGreaterThan(series[0]);
    expect(series[2]).toBeGreaterThan(series[1]);
    expect(series[3]).toBeLessThan(series[2]);
    expect(series.at(-1)).toBe(0);
  });

  it('the limit applies per connection: two connections with 60 pending each take 50 each and keep 10 each', async () => {
    const { service, arrive, backlogOf, observations } = setup([
      'conn-a',
      'conn-b',
    ]);
    arrive('conn-a', 60, 'a');
    arrive('conn-b', 60, 'b');

    await service.syncTenant(TENANT_ID, NOW);

    expect(observations.process).toHaveBeenCalledTimes(100);
    expect(backlogOf('conn-a')).toEqual([10]);
    expect(backlogOf('conn-b')).toEqual([10]);
  });
});
