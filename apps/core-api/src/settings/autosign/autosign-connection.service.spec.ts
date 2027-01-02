import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  AutosignConnectionService,
  normalizeAutosignBaseUrl,
} from './autosign-connection.service.js';
import { SignatureProviderError } from '../../signature/signature-provider.port.js';
import { encryptSecretEnvelope } from '../../common/crypto/secret-envelope.js';

const TENANT = 'tenant-1';
const KEK = Buffer.alloc(32, 3);

describe('normalizeAutosignBaseUrl', () => {
  it('keeps origin and path without trailing slash, query or fragment', () => {
    expect(normalizeAutosignBaseUrl('https://Sign.Dealer.test/')).toBe(
      'https://sign.dealer.test',
    );
    expect(
      normalizeAutosignBaseUrl('https://sign.dealer.test/proxy/?x=1#f'),
    ).toBe('https://sign.dealer.test/proxy');
  });

  it.each([
    'http://sign.dealer.test',
    'https://10.0.0.5',
    'https://127.0.0.1',
    'https://localhost',
    'https://sign.dealer.test:1090',
    'https://user:pw@sign.dealer.test',
    'not a url',
  ])('rejects %s with a base URL field error', (raw) => {
    expect.assertions(2);
    try {
      normalizeAutosignBaseUrl(raw);
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toEqual(
        expect.objectContaining({
          code: 'AUTOSIGN_BASE_URL_NOT_ALLOWED',
          field: 'baseUrl',
        }),
      );
    }
  });
});

describe('AutosignConnectionService.test', () => {
  const previousKey = process.env.SECRET_ENCRYPTION_KEY;
  const listClients = vi.fn();
  const row = {
    id: 'conn-1',
    tenant_id: TENANT,
    base_url: 'https://sign.dealer.test',
    api_user_id: 'acp',
    api_key_envelope: '',
    retired_at: null,
  };
  const prisma = {
    autosignConnection: { findFirst: vi.fn() },
    user: { findFirst: vi.fn().mockResolvedValue({ id: 'user-1' }) },
  };
  const health = {
    resume: vi.fn().mockResolvedValue('RESUMED'),
    recordProbeFailure: vi.fn().mockResolvedValue('STILL_DOWN'),
    probe: vi.fn(),
  };
  const service = new AutosignConnectionService(
    prisma as never,
    {
      getTenantId: () => Promise.resolve(TENANT),
      getAuthenticatedUser: () => ({ userId: 'firebase-1' }),
    } as never,
    {} as never,
    {} as never,
    { listClients } as never,
    health as never,
  );

  beforeAll(() => {
    process.env.SECRET_ENCRYPTION_KEY = KEK.toString('base64');
    row.api_key_envelope = encryptSecretEnvelope(
      'the-secret',
      `autosign-connection:${TENANT}:conn-1`,
      KEK,
    );
  });
  afterAll(() => {
    if (previousKey === undefined) delete process.env.SECRET_ENCRYPTION_KEY;
    else process.env.SECRET_ENCRYPTION_KEY = previousKey;
  });
  beforeEach(() => {
    prisma.autosignConnection.findFirst.mockResolvedValue(row);
    listClients.mockReset();
    health.resume.mockClear();
    health.recordProbeFailure.mockClear();
  });

  it('decrypts the key only for the provider call and reports the tablets', async () => {
    listClients.mockResolvedValue([
      { id: 't1', name: 'Tablet', active: true, type: 'CLIENT' },
    ]);
    const result = await service.test('conn-1');
    expect(result.status).toBe('CONNECTED');
    expect(result.clients).toHaveLength(1);
    expect(listClients).toHaveBeenCalledWith({
      baseUrl: 'https://sign.dealer.test',
      userId: 'acp',
      apiKey: 'the-secret',
    });
    expect(JSON.stringify(result)).not.toContain('the-secret');
  });

  it('answers wrong credentials for UNAUTHORIZED and unreachable for everything else', async () => {
    listClients.mockRejectedValueOnce(
      new SignatureProviderError('UNAUTHORIZED', 'HTTP_401', 401),
    );
    expect((await service.test('conn-1')).status).toBe('CREDENTIALS_INVALID');
    listClients.mockRejectedValueOnce(
      new SignatureProviderError('PROVIDER_UNAVAILABLE', 'HTTP_500', 500),
    );
    expect((await service.test('conn-1')).status).toBe('UNREACHABLE');
    listClients.mockRejectedValueOnce(new Error('boom'));
    expect((await service.test('conn-1')).status).toBe('UNREACHABLE');
  });

  it('"Verbindung testen" is the health probe: a paused connection resumes on a good answer', async () => {
    const pausedAt = new Date('2026-12-18T09:00:00.000Z');
    prisma.autosignConnection.findFirst.mockResolvedValue({
      ...row,
      paused_at: pausedAt,
    });
    listClients.mockResolvedValue([]);
    await service.test('conn-1');
    expect(health.resume).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'conn-1' }),
      expect.any(Date),
      'user-1',
    );
    expect(health.recordProbeFailure).not.toHaveBeenCalled();
  });

  it('a failed test of a paused connection takes the next backoff step and does not resume', async () => {
    prisma.autosignConnection.findFirst.mockResolvedValue({
      ...row,
      paused_at: new Date('2026-12-18T09:00:00.000Z'),
    });
    listClients.mockRejectedValue(
      new SignatureProviderError('UNAUTHORIZED', 'HTTP_401', 401),
    );
    expect((await service.test('conn-1')).status).toBe('CREDENTIALS_INVALID');
    expect(health.recordProbeFailure).toHaveBeenCalledTimes(1);
    expect(health.resume).not.toHaveBeenCalled();
  });

  it('a connection that is not paused is left to the sync: no health call', async () => {
    listClients.mockResolvedValue([]);
    await service.test('conn-1');
    expect(health.resume).not.toHaveBeenCalled();
    expect(health.recordProbeFailure).not.toHaveBeenCalled();
  });
});
