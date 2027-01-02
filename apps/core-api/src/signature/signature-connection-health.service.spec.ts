import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignatureConnectionHealthService } from './signature-connection-health.service.js';
import { SignatureProviderError } from './signature-provider.port.js';
import {
  CONNECTION_ID,
  NOW,
  TENANT_ID,
  captureLogs,
  createFakeProvider,
  createFakeSignatureDb,
  freezeClock,
  makeConnection,
} from './signature.spec.support.js';

const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);
const refused = () =>
  new SignatureProviderError('UNAUTHORIZED', 'HTTP_401', 401);
const unavailable = () =>
  new SignatureProviderError('PROVIDER_UNAVAILABLE', 'HTTP_503', 503);

function setup(connection: Parameters<typeof makeConnection>[0] = {}) {
  const db = createFakeSignatureDb({
    connections: [makeConnection(connection)],
  });
  const provider = createFakeProvider();
  const audit = {
    recordTenantMutation: vi.fn().mockResolvedValue(undefined),
  };
  const notifications = {
    enqueueTenantAdminsInTx: vi.fn().mockResolvedValue(['outbox-1']),
    wakeUp: vi.fn().mockResolvedValue(undefined),
  };
  const telemetry = { metric: vi.fn(), alert: vi.fn() };
  const credentials = {
    resolve: vi
      .fn()
      .mockReturnValue({ baseUrl: 'b', userId: 'u', apiKey: 'k' }),
  };
  const service = new SignatureConnectionHealthService(
    db.prisma as never,
    provider,
    credentials as never,
    audit as never,
    notifications as never,
    telemetry as never,
  );
  const row = () =>
    db.prisma.autosignConnection.findFirst({
      where: { id: CONNECTION_ID },
    }) as Promise<ReturnType<typeof makeConnection>>;
  return { db, provider, audit, notifications, telemetry, service, row };
}

describe('SignatureConnectionHealthService', () => {
  beforeEach(() => freezeClock());
  afterEach(() => vi.useRealTimers());

  describe('pausing', () => {
    it('WHEN autosign answers 401 THEN the connection is paused, OWNER/ADMIN are notified and an alert is raised', async () => {
      const { service, row, notifications, audit, telemetry } = setup();
      const connection = await row();

      await expect(
        service.recordSyncFailure(connection, refused(), NOW),
      ).resolves.toBe(true);

      await expect(row()).resolves.toMatchObject({
        paused_at: NOW,
        paused_reason: 'UNAUTHORIZED',
        next_probe_at: minutes(5),
        probe_attempts: 0,
      });
      expect(notifications.enqueueTenantAdminsInTx).toHaveBeenCalledTimes(1);
      const [, event] = notifications.enqueueTenantAdminsInTx.mock.calls[0];
      expect(event).toMatchObject({
        tenantId: TENANT_ID,
        eventType: 'AUTOSIGN_CONNECTION_PAUSED',
        sourceEntityId: CONNECTION_ID,
      });
      expect(notifications.wakeUp).toHaveBeenCalledWith(TENANT_ID, [
        'outbox-1',
      ]);
      expect(audit.recordTenantMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          entityId: CONNECTION_ID,
          actorType: 'SYSTEM',
          after: {
            paused_at: NOW.toISOString(),
            paused_reason: 'UNAUTHORIZED',
          },
        }),
        expect.anything(),
      );
      expect(telemetry.alert).toHaveBeenCalledWith(
        'CONNECTION_PAUSED',
        CONNECTION_ID,
        'UNAUTHORIZED',
      );
    });

    it('two failures only count; the third in a row pauses', async () => {
      const { service, row, notifications } = setup();
      await service.recordSyncFailure(await row(), unavailable(), NOW);
      await service.recordSyncFailure(await row(), unavailable(), NOW);
      await expect(row()).resolves.toMatchObject({
        paused_at: null,
        consecutive_sync_failures: 2,
      });
      expect(notifications.enqueueTenantAdminsInTx).not.toHaveBeenCalled();

      await expect(
        service.recordSyncFailure(await row(), unavailable(), NOW),
      ).resolves.toBe(true);
      await expect(row()).resolves.toMatchObject({
        paused_at: NOW,
        paused_reason: 'SYNC_FAILURES',
        consecutive_sync_failures: 0,
      });
    });

    it('a good run in between resets the streak', async () => {
      const { service, row } = setup();
      await service.recordSyncFailure(await row(), unavailable(), NOW);
      await service.recordSyncFailure(await row(), unavailable(), NOW);
      await service.recordSyncSuccess(await row());
      await service.recordSyncFailure(await row(), unavailable(), NOW);
      await expect(row()).resolves.toMatchObject({
        paused_at: null,
        consecutive_sync_failures: 1,
      });
    });

    it('pausing twice notifies once', async () => {
      const { service, row, notifications } = setup();
      const connection = await row();
      await service.pause(connection, 'UNAUTHORIZED', NOW);
      await expect(
        service.pause(connection, 'UNAUTHORIZED', NOW),
      ).resolves.toBe(false);
      expect(notifications.enqueueTenantAdminsInTx).toHaveBeenCalledTimes(1);
    });

    it('a 401 outside the sync (dispatch, refresh) pauses; other errors do not', async () => {
      const { service, row } = setup();
      await service.recordProviderFailure(await row(), unavailable(), NOW);
      await expect(row()).resolves.toMatchObject({ paused_at: null });
      await service.recordProviderFailure(await row(), refused(), NOW);
      await expect(row()).resolves.toMatchObject({ paused_at: NOW });
    });
  });

  describe('health probe and auto-resume', () => {
    const paused = { paused_at: NOW, paused_reason: 'UNAUTHORIZED' };

    it('WHEN the probe gets 200 THEN paused_at is cleared with audit and a notice', async () => {
      const { service, provider, row, audit, notifications } = setup({
        ...paused,
        next_probe_at: NOW,
        probe_attempts: 2,
      });
      provider.listClients.mockResolvedValue([]);

      await service.probeDue(TENANT_ID, minutes(1));

      expect(provider.listClients).toHaveBeenCalledTimes(1);
      await expect(row()).resolves.toMatchObject({
        paused_at: null,
        paused_reason: null,
        next_probe_at: null,
        probe_attempts: 0,
      });
      expect(audit.recordTenantMutation).toHaveBeenCalledTimes(1);
      const [, event] = notifications.enqueueTenantAdminsInTx.mock.calls[0];
      expect(event).toMatchObject({
        eventType: 'AUTOSIGN_CONNECTION_RESUMED',
      });
    });

    it('backs off 5, 15, 30 minutes, then hourly, while the probe fails', async () => {
      const { service, provider, row } = setup({
        ...paused,
        next_probe_at: NOW,
      });
      provider.listClients.mockRejectedValue(unavailable());
      const seen: number[] = [];
      for (let i = 0; i < 5; i += 1) {
        await service.probe(await row(), NOW);
        const next = (await row()).next_probe_at as Date;
        seen.push((next.getTime() - NOW.getTime()) / 60_000);
      }
      expect(seen).toEqual([15, 30, 60, 60, 60]);
      await expect(row()).resolves.toMatchObject({ paused_at: NOW });
    });

    it('does not probe before next_probe_at, nor a connection that is not paused', async () => {
      const { service, provider } = setup({
        ...paused,
        next_probe_at: minutes(5),
      });
      await service.probeDue(TENANT_ID, minutes(4));
      expect(provider.listClients).not.toHaveBeenCalled();

      const other = setup();
      await other.service.probeDue(TENANT_ID, minutes(60));
      expect(other.provider.listClients).not.toHaveBeenCalled();
    });

    it('"Schlüssel ersetzen" probes at once, whatever next_probe_at says', async () => {
      const { service, provider, row } = setup({
        ...paused,
        next_probe_at: minutes(30),
      });
      provider.listClients.mockResolvedValue([]);
      await expect(service.probe(await row(), NOW, 'user-1')).resolves.toBe(
        'RESUMED',
      );
      await expect(row()).resolves.toMatchObject({ paused_at: null });
    });

    it('keeps provider text and the key out of logs', async () => {
      const logs = captureLogs();
      const { service, provider, row } = setup({
        ...paused,
        next_probe_at: NOW,
      });
      provider.listClients.mockRejectedValue(unavailable());
      await service.probe(await row(), NOW);
      expect(logs.text()).not.toContain('envelope');
      expect(logs.text()).not.toContain('https://');
    });
  });
});
