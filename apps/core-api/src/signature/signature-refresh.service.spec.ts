import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpException } from '@nestjs/common';
import { SignatureRefreshService } from './signature-refresh.service.js';
import { SignatureProviderError } from './signature-provider.port.js';
import {
  NOW,
  REQUEST_ID,
  TENANT_ID,
  createFakeSignatureDb,
  freezeClock,
  makeConnection,
  makeRequest,
} from './signature.spec.support.js';

const SENT = { status: 'SENT' as const, external_version_id: 'v1' };
const seconds = (n: number) => new Date(NOW.getTime() + n * 1000);

function setup(
  options: {
    request?: Parameters<typeof makeRequest>[0];
    connection?: Parameters<typeof makeConnection>[0];
  } = {},
) {
  const db = createFakeSignatureDb({
    requests: [makeRequest(options.request ?? SENT)],
    connections: [makeConnection(options.connection)],
  });
  const refresher = {
    refresh: vi
      .fn()
      .mockResolvedValue({ observation: 'PENDING', cancelled: false }),
  };
  const health = {
    recordProviderFailure: vi.fn().mockResolvedValue(undefined),
  };
  const credentials = {
    resolve: vi
      .fn()
      .mockReturnValue({ baseUrl: 'b', userId: 'u', apiKey: 'k' }),
  };
  const service = new SignatureRefreshService(
    db.prisma as never,
    credentials as never,
    refresher as never,
    health as never,
  );
  return { db, refresher, health, service };
}

const statusOf = (promise: Promise<unknown>) =>
  promise.then(
    () => 200,
    (error: unknown) =>
      error instanceof HttpException ? error.getStatus() : 500,
  );

describe('SignatureRefreshService', () => {
  beforeEach(() => freezeClock());
  afterEach(() => vi.useRealTimers());

  it('refreshes the folder of one request and returns the stored state', async () => {
    const { refresher, service } = setup();
    const result = await service.refresh(REQUEST_ID, TENANT_ID, NOW);
    expect(refresher.refresh).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ refreshed: true });
    expect(result.request.id).toBe(REQUEST_ID);
  });

  it('WHEN "Status aktualisieren" is triggered twice within 30 s THEN the second call is 429', async () => {
    const { refresher, service } = setup();
    await expect(
      statusOf(service.refresh(REQUEST_ID, TENANT_ID, NOW)),
    ).resolves.toBe(200);
    await expect(
      statusOf(service.refresh(REQUEST_ID, TENANT_ID, seconds(10))),
    ).resolves.toBe(429);
    expect(refresher.refresh).toHaveBeenCalledTimes(1);
  });

  it('WHEN the kind check refuses THEN nothing is refreshed and the throttle is not spent', async () => {
    const { refresher, service } = setup();
    const refuse = () => {
      throw new Error('refused');
    };
    await expect(
      service.refresh(REQUEST_ID, TENANT_ID, NOW, refuse),
    ).rejects.toThrow('refused');
    expect(refresher.refresh).not.toHaveBeenCalled();
    await expect(
      statusOf(service.refresh(REQUEST_ID, TENANT_ID, NOW)),
    ).resolves.toBe(200);
  });

  it('allows the next refresh after 30 s', async () => {
    const { refresher, service } = setup();
    await service.refresh(REQUEST_ID, TENANT_ID, NOW);
    await expect(
      statusOf(service.refresh(REQUEST_ID, TENANT_ID, seconds(30))),
    ).resolves.toBe(200);
    expect(refresher.refresh).toHaveBeenCalledTimes(2);
  });

  it('answers 429 with the stable code', async () => {
    const { service } = setup({
      request: { ...SENT, last_refresh_requested_at: seconds(-5) },
    });
    await expect(
      service.refresh(REQUEST_ID, TENANT_ID, NOW),
    ).rejects.toMatchObject({
      response: { code: 'SIGNATURE_REFRESH_THROTTLED' },
    });
  });

  it('does not ask autosign about a request that is already final', async () => {
    const { refresher, service } = setup({
      request: { ...SENT, status: 'SIGNED' },
    });
    await expect(
      service.refresh(REQUEST_ID, TENANT_ID, NOW),
    ).resolves.toMatchObject({ refreshed: false });
    expect(refresher.refresh).not.toHaveBeenCalled();
  });

  it('refuses a request of another tenant', async () => {
    const { service } = setup();
    await expect(
      service.refresh(REQUEST_ID, 'other-tenant', NOW),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('refuses a paused connection with 409', async () => {
    const { refresher, service } = setup({ connection: { paused_at: NOW } });
    await expect(
      service.refresh(REQUEST_ID, TENANT_ID, NOW),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'AUTOSIGN_CONNECTION_PAUSED' },
    });
    expect(refresher.refresh).not.toHaveBeenCalled();
  });

  it('an unreachable autosign is 503, and a 401 is reported to the health service', async () => {
    const { refresher, health, service } = setup();
    const refused = new SignatureProviderError('UNAUTHORIZED', 'HTTP_401', 401);
    refresher.refresh.mockRejectedValue(refused);
    await expect(
      service.refresh(REQUEST_ID, TENANT_ID, NOW),
    ).rejects.toMatchObject({ status: 503 });
    expect(health.recordProviderFailure).toHaveBeenCalledWith(
      expect.objectContaining({ tenant_id: TENANT_ID }),
      refused,
      NOW,
    );
  });
});
