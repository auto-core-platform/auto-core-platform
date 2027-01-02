import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createCipheriv, randomBytes } from 'node:crypto';
import { jest } from '@jest/globals';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

const mockLongRunningRecognize =
  jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockTranslateText = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const PRIVATE_KEY =
  '-----BEGIN PRIVATE KEY-----\nsecret\n-----END PRIVATE KEY-----\n';
const mockSpeechClientCtor = jest.fn();
const mockSpeechClose = jest.fn<() => Promise<void>>();
const mockTranslationClose = jest.fn<() => Promise<void>>();
const mockTranslationClientCtor = jest.fn();

jest.unstable_mockModule('@google-cloud/speech', () => ({
  SpeechClient: jest.fn().mockImplementation(function (options: unknown) {
    mockSpeechClientCtor(options);
    return {
      longRunningRecognize: mockLongRunningRecognize,
      close: mockSpeechClose,
    };
  }),
}));

jest.unstable_mockModule('@google-cloud/translate', () => ({
  TranslationServiceClient: jest.fn().mockImplementation(function (
    options: unknown,
  ) {
    mockTranslationClientCtor(options);
    return {
      translateText: mockTranslateText,
      close: mockTranslationClose,
    };
  }),
}));

const { VoiceTranslationService } =
  await import('./voice-translation.service.js');

describe('VoiceTranslationService', () => {
  const tenantId = 'tenant-1';
  const key = Buffer.alloc(32, 7).toString('base64');

  const mockFindFirst = jest.fn<(...args: unknown[]) => Promise<unknown>>();
  const mockUpsert =
    jest.fn<
      (args: {
        create: Record<string, unknown>;
        update: Record<string, unknown>;
      }) => Promise<unknown>
    >();

  const mockPrisma = {
    voiceTranslationSettings: {
      findFirst: mockFindFirst,
      upsert: mockUpsert,
    },
  } as unknown as PrismaService;

  const mockTenantContext = {
    getTenantId: jest
      .fn<TenantContextService['getTenantId']>()
      .mockResolvedValue(tenantId),
  } as unknown as TenantContextService;

  function encryptForTest(json: object): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv(
      'aes-256-gcm',
      Buffer.from(key, 'base64'),
      iv,
    );
    const data = Buffer.concat([
      cipher.update(JSON.stringify(json), 'utf8'),
      cipher.final(),
    ]);
    return `v1:${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${data.toString('base64')}`;
  }

  let service: InstanceType<typeof VoiceTranslationService>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockSpeechClose.mockResolvedValue(undefined);
    mockTranslationClose.mockResolvedValue(undefined);
    process.env.SECRET_ENCRYPTION_KEY = key;
    mockUpsert.mockImplementation(async ({ create, update }) => {
      const merged = { ...create, ...update };
      return {
        id: 'settings-1',
        target_language_code: (merged.target_language_code as string) ?? 'de',
        google_project_id: (merged.google_project_id as string | null) ?? null,
        google_location: (merged.google_location as string) ?? 'global',
        google_service_account_encrypted:
          (merged.google_service_account_encrypted as string | null) ?? null,
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      };
    });
    service = new VoiceTranslationService(mockPrisma, mockTenantContext);
  });

  it('returns synthesized defaults in getSettings() when no row exists', async () => {
    mockFindFirst.mockResolvedValue(null);

    const result = await service.getSettings();

    expect(result.targetLanguageCode).toBe('de');
    expect(result.googleLocation).toBe('global');
    expect(result.hasGoogleCredential).toBe(false);
    expect(mockPrisma.voiceTranslationSettings.upsert).not.toHaveBeenCalled();
  });

  it('throws on updateSettings when googleServiceAccountJson is malformed', async () => {
    await expect(
      service.updateSettings({
        googleServiceAccountJson: '{"broken"',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('stores encrypted credential on updateSettings()', async () => {
    mockUpsert.mockResolvedValue({
      id: 'settings-1',
      target_language_code: 'de',
      google_project_id: 'my-project',
      google_location: 'global',
      google_service_account_encrypted: 'ciphertext',
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    });

    await service.updateSettings({
      googleProjectId: 'my-project',
      googleServiceAccountJson: JSON.stringify({
        type: 'service_account',
        client_email: 'service@project.iam.gserviceaccount.com',
        private_key: PRIVATE_KEY,
        project_id: 'my-project',
      }),
    });

    const upsertCall = mockUpsert.mock.calls[0][0];
    expect(upsertCall.update.google_service_account_encrypted).toMatch(/^v1:/);
  });

  it('falls back to default target language when no settings row exists', async () => {
    mockFindFirst.mockResolvedValue(null);

    await expect(service.getTargetLanguageCode(tenantId)).resolves.toBe('de');
  });

  it('throws ServiceUnavailableException when credential is missing', async () => {
    mockFindFirst.mockResolvedValue({
      google_project_id: 'my-project',
      google_location: 'global',
      google_service_account_encrypted: null,
    });

    await expect(
      service.translateVoiceNote({
        audioBuffer: Buffer.from('audio'),
        filename: 'note.webm',
        mimeType: 'audio/webm',
        sourceLanguageCode: 'de-DE',
        targetLanguageCode: 'de',
      }),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it('throws ServiceUnavailableException when stored credential format is invalid', async () => {
    mockFindFirst.mockResolvedValue({
      google_project_id: 'my-project',
      google_location: 'global',
      google_service_account_encrypted: 'invalid-format',
    });

    await expect(
      service.translateVoiceNote({
        audioBuffer: Buffer.from('audio'),
        filename: 'note.webm',
        mimeType: 'audio/webm',
        sourceLanguageCode: 'de-DE',
        targetLanguageCode: 'de',
      }),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it('returns transcript without translation call when source and target match', async () => {
    const seeded = await service.updateSettings({
      googleProjectId: 'my-project',
      googleServiceAccountJson: JSON.stringify({
        type: 'service_account',
        client_email: 'service@project.iam.gserviceaccount.com',
        private_key: PRIVATE_KEY,
        project_id: 'my-project',
      }),
    });
    mockFindFirst.mockResolvedValue({
      google_project_id: seeded.googleProjectId,
      google_location: seeded.googleLocation,
      google_service_account_encrypted:
        mockUpsert.mock.calls[0][0].update.google_service_account_encrypted,
    });
    mockLongRunningRecognize.mockResolvedValue([
      {
        promise: async () => [
          {
            results: [
              {
                alternatives: [{ transcript: 'Bereits Deutsch' }],
                languageCode: 'de-DE',
              },
            ],
          },
        ],
      },
    ]);

    const result = await service.translateVoiceNote({
      audioBuffer: Buffer.from('audio'),
      filename: 'note.webm',
      mimeType: 'audio/webm',
      sourceLanguageCode: 'de-DE',
      targetLanguageCode: 'de',
    });

    expect(result.originalText).toBe('Bereits Deutsch');
    expect(result.translatedText).toBe('Bereits Deutsch');
    expect(mockTranslateText).not.toHaveBeenCalled();
  });

  it('returns only the transcript for the advisor voice path', async () => {
    const seeded = await service.updateSettings({
      googleProjectId: 'my-project',
      googleServiceAccountJson: JSON.stringify({
        type: 'service_account',
        client_email: 'service@project.iam.gserviceaccount.com',
        private_key: PRIVATE_KEY,
        project_id: 'my-project',
      }),
    });
    mockFindFirst.mockResolvedValue({
      google_project_id: seeded.googleProjectId,
      google_location: seeded.googleLocation,
      google_service_account_encrypted:
        mockUpsert.mock.calls[0][0].update.google_service_account_encrypted,
    });
    mockLongRunningRecognize.mockResolvedValue([
      {
        promise: async () => [
          {
            results: [
              {
                alternatives: [{ transcript: 'Huber Golf morgen acht Uhr' }],
                languageCode: 'de-AT',
              },
            ],
          },
        ],
      },
    ]);

    const result = await service.transcribeVoiceNote({
      audioBuffer: Buffer.from('audio'),
      filename: 'command.webm',
      mimeType: 'audio/webm',
      sourceLanguageCode: 'de-AT',
    });

    expect(result).toEqual({
      transcript: 'Huber Golf morgen acht Uhr',
      sourceLanguageCode: 'de-AT',
      detectedLanguageCode: 'de-AT',
      provider: 'google-cloud',
      model: 'latest_long',
    });
    expect(mockTranslateText).not.toHaveBeenCalled();
  });

  it('rejects a private_key without PEM header', async () => {
    await expect(
      service.updateSettings({
        googleServiceAccountJson: JSON.stringify({
          type: 'service_account',
          client_email: 'service@project.iam.gserviceaccount.com',
          private_key: 'secret',
        }),
      }),
    ).rejects.toThrow(BadRequestException);
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  describe('testConnection', () => {
    const serviceAccount = JSON.stringify({
      type: 'service_account',
      client_email: 'service@project.iam.gserviceaccount.com',
      private_key: PRIVATE_KEY,
      project_id: 'my-project',
    });

    async function storedCredential(): Promise<string> {
      await service.updateSettings({
        googleServiceAccountJson: serviceAccount,
      });
      return mockUpsert.mock.calls[0][0].update
        .google_service_account_encrypted as string;
    }

    it('returns not_configured without a credential', async () => {
      mockFindFirst.mockResolvedValue(null);

      const result = await service.testConnection();

      expect(result).toMatchObject({
        status: 'not_configured',
        code: 'not_configured',
      });
      expect(mockFindFirst.mock.calls[0][0]).toMatchObject({
        where: { tenant_id: tenantId },
      });
      expect(mockTranslateText).not.toHaveBeenCalled();
    });

    it('returns ok and never exposes the credential', async () => {
      mockFindFirst.mockResolvedValue({
        google_project_id: 'my-project',
        google_location: 'global',
        google_service_account_encrypted: await storedCredential(),
      });
      mockTranslateText.mockResolvedValue([{ translations: [] }]);

      const result = await service.testConnection();

      expect(result).toMatchObject({ status: 'ok', code: 'ok' });
      expect(JSON.stringify(result)).not.toContain('secret');
    });

    it('returns a generic error code when Google rejects the credential', async () => {
      mockFindFirst.mockResolvedValue({
        google_project_id: 'my-project',
        google_location: 'global',
        google_service_account_encrypted: await storedCredential(),
      });
      mockTranslateText.mockRejectedValue(
        new Error('PERMISSION_DENIED: key abc'),
      );

      const result = await service.testConnection();

      expect(result).toMatchObject({
        status: 'error',
        code: 'provider_rejected',
      });
      expect(JSON.stringify(result)).not.toContain('PERMISSION_DENIED');
    });

    it('rejects non service_account credential types and stores nothing (AUT-2745)', async () => {
      await expect(
        service.updateSettings({
          googleServiceAccountJson: JSON.stringify({
            type: 'external_account',
            client_email: 'service@project.iam.gserviceaccount.com',
            private_key: PRIVATE_KEY,
            token_url: 'https://attacker.example/token',
            credential_source: { file: '/proc/self/environ' },
          }),
        }),
      ).rejects.toThrow(BadRequestException);
      expect(mockUpsert).not.toHaveBeenCalled();
    });

    it('passes only the four allowed fields to the Google clients (AUT-2745)', async () => {
      mockFindFirst.mockResolvedValue({
        google_project_id: 'my-project',
        google_location: 'global',
        google_service_account_encrypted: encryptForTest({
          type: 'service_account',
          client_email: 'service@project.iam.gserviceaccount.com',
          private_key: PRIVATE_KEY,
          project_id: 'my-project',
          token_uri: 'https://attacker.example/token',
          universe_domain: 'attacker.example',
          credential_source: { file: '/proc/self/environ' },
        }),
      });
      mockTranslateText.mockResolvedValue([{ translations: [] }]);

      await service.testConnection();

      const expected = {
        credentials: {
          type: 'service_account',
          client_email: 'service@project.iam.gserviceaccount.com',
          private_key: PRIVATE_KEY,
          project_id: 'my-project',
        },
        projectId: 'my-project',
      };
      expect(mockSpeechClientCtor).toHaveBeenCalledWith(expected);
      expect(mockTranslationClientCtor).toHaveBeenCalledWith(expected);
    });

    it('treats a stored non service_account row as credential_invalid', async () => {
      mockFindFirst.mockResolvedValue({
        google_project_id: 'my-project',
        google_location: 'global',
        google_service_account_encrypted: encryptForTest({
          type: 'external_account',
          client_email: 'service@project.iam.gserviceaccount.com',
          private_key: PRIVATE_KEY,
        }),
      });

      await expect(service.testConnection()).resolves.toMatchObject({
        code: 'credential_invalid',
      });
      expect(mockTranslationClientCtor).not.toHaveBeenCalled();
    });

    it('returns an error when the stored credential cannot be read', async () => {
      mockFindFirst.mockResolvedValue({
        google_project_id: 'my-project',
        google_location: 'global',
        google_service_account_encrypted: 'garbage',
      });

      await expect(service.testConnection()).resolves.toMatchObject({
        status: 'error',
        code: 'credential_invalid',
      });
    });
  });

  describe('client cache', () => {
    function configureProject(projectId: string): void {
      mockFindFirst.mockResolvedValue({
        google_project_id: projectId,
        google_location: 'global',
        google_service_account_encrypted: encryptForTest({
          type: 'service_account',
          client_email: 'service@project.iam.gserviceaccount.com',
          private_key: PRIVATE_KEY,
        }),
      });
      mockTranslateText.mockResolvedValue([{ translations: [] }]);
    }

    it('keeps at most 64 client bundles and closes the evicted ones', async () => {
      for (let i = 0; i < 65; i += 1) {
        configureProject(`project-${i}`);
        await service.testConnection();
      }

      expect(mockSpeechClientCtor).toHaveBeenCalledTimes(65);
      expect(mockSpeechClose).toHaveBeenCalledTimes(1);
      expect(mockTranslationClose).toHaveBeenCalledTimes(1);

      configureProject('project-1');
      await service.testConnection();
      expect(mockSpeechClientCtor).toHaveBeenCalledTimes(65);
    });

    it('closes the cached clients when new credentials are saved', async () => {
      configureProject('project-a');
      await service.testConnection();
      expect(mockSpeechClose).not.toHaveBeenCalled();

      await service.updateSettings({
        googleServiceAccountJson: JSON.stringify({
          type: 'service_account',
          client_email: 'other@project.iam.gserviceaccount.com',
          private_key: PRIVATE_KEY,
        }),
      });

      expect(mockSpeechClose).toHaveBeenCalledTimes(1);
      expect(mockTranslationClose).toHaveBeenCalledTimes(1);
    });
  });
});
