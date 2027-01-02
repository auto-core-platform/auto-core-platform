import { describe, expect, it, vi } from 'vitest';
import { AutosignFailedRequestService } from './autosign-failed-request.service.js';

const TENANT = 'tenant-1';
const CONNECTION = 'conn-1';
const CREATED = new Date('2026-12-18T08:00:00.000Z');
const FAILED_AT = new Date('2026-12-18T09:00:00.000Z');

const failed = {
  id: 'req-1',
  kind: 'WORKSHOP_ESTIMATE',
  channel: 'TABLET',
  site_id: 'site-1',
  status: 'FAILED',
  created_at: CREATED,
  updated_at: FAILED_AT,
  last_error_type: 'CLIENT_UNKNOWN',
  last_error_code: '2000',
  dispatch_attempts: 3,
  // Personal data that must never reach the list.
  signee_name: 'Erika Mustermann',
  signee_email: 'erika@example.test',
  recipient_email: 'kunde@example.test',
  signing_url_envelope: 'env1:secret',
};

function setup(connectionExists = true) {
  const prisma = {
    autosignConnection: {
      findFirst: vi
        .fn()
        .mockResolvedValue(connectionExists ? { id: CONNECTION } : null),
    },
    signatureRequest: { findMany: vi.fn().mockResolvedValue([failed]) },
    user: { findFirst: vi.fn().mockResolvedValue({ id: 'user-1' }) },
  };
  const requests = {
    retryFailed: vi.fn().mockResolvedValue({
      id: 'req-2',
      status: 'PREPARING',
      replaces_request_id: 'req-1',
    }),
  };
  const service = new AutosignFailedRequestService(
    prisma as never,
    {
      getTenantId: () => Promise.resolve(TENANT),
      getAuthenticatedUser: () => ({ userId: 'firebase-1' }),
    } as never,
    requests as never,
  );
  return { prisma, requests, service };
}

describe('AutosignFailedRequestService', () => {
  it('lists the failed requests of the connection that nobody retried, with codes only', async () => {
    const { prisma, service } = setup();
    const result = await service.list(CONNECTION);
    expect(prisma.signatureRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: TENANT,
          connection_id: CONNECTION,
          status: 'FAILED',
          replaced_by: null,
        },
      }),
    );
    expect(result.data).toEqual([
      {
        id: 'req-1',
        kind: 'WORKSHOP_ESTIMATE',
        channel: 'TABLET',
        siteId: 'site-1',
        createdAt: CREATED.toISOString(),
        failedAt: FAILED_AT.toISOString(),
        errorType: 'CLIENT_UNKNOWN',
        errorCode: '2000',
        attempts: 3,
      },
    ]);
    const text = JSON.stringify(result);
    for (const forbidden of ['Mustermann', 'example.test', 'env1:']) {
      expect(text).not.toContain(forbidden);
    }
  });

  it('answers 404 for a connection of another tenant', async () => {
    const { service } = setup(false);
    await expect(service.list(CONNECTION)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('"Erneut versuchen" creates the replacement as the acting admin', async () => {
    const { requests, service } = setup();
    await expect(service.retry(CONNECTION, 'req-1', 'key-1')).resolves.toEqual({
      id: 'req-2',
      replacesId: 'req-1',
      status: 'PREPARING',
    });
    expect(requests.retryFailed).toHaveBeenCalledWith(
      'req-1',
      CONNECTION,
      'user-1',
      TENANT,
      'key-1',
    );
  });
});
