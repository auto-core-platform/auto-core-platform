import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { TranslationServiceClient } from '@google-cloud/translate';
import { SpeechClient } from '@google-cloud/speech';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { IntegrationTestResultDto } from '../common/dto/integration-test-result.dto.js';
import type {
  UpdateVoiceTranslationSettingsDto,
  VoiceTranslationSettingsResponseDto,
} from './dto/voice-translation-settings.dto.js';
import type {
  VoiceTranslationRequest,
  VoiceTranslationResult,
  VoiceTranscriptResult,
} from './voice-translation.types.js';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';

const DEFAULT_TARGET_LANGUAGE = 'de';
const DEFAULT_LOCATION = 'global';
const PROVIDER_NAME = 'google-cloud';
const MODEL_NAME = 'latest_long';
const LANGUAGE_CODE_PATTERN = /^[a-z]{2,3}(-[a-zA-Z0-9]{2,8})*$/;

function normalizeLanguageCode(value: string): string {
  const trimmed = value.trim();
  if (!LANGUAGE_CODE_PATTERN.test(trimmed)) {
    throw new BadRequestException(
      `Language code "${value}" is invalid. Use a BCP-47 code like "de", "de-DE", or "pl-PL".`,
    );
  }
  return trimmed;
}

function normalizeTargetTranslationLanguage(value: string): string {
  const normalized = normalizeLanguageCode(value).toLowerCase();
  const [base] = normalized.split('-');
  return base;
}

function toRecognitionEncoding(
  mimeType: string,
): 'WEBM_OPUS' | 'MP3' | 'OGG_OPUS' | 'LINEAR16' | 'FLAC' | undefined {
  const normalized = mimeType.toLowerCase();
  if (normalized.includes('webm')) return 'WEBM_OPUS';
  if (normalized.includes('mpeg') || normalized.includes('mp3')) return 'MP3';
  if (normalized.includes('ogg')) return 'OGG_OPUS';
  if (normalized.includes('wav')) return 'LINEAR16';
  if (normalized.includes('flac')) return 'FLAC';
  return undefined;
}

const MAX_CLIENT_EMAIL_LENGTH = 320;

function isServiceAccountEmail(value: string): boolean {
  if (value.length > MAX_CLIENT_EMAIL_LENGTH || /\s/.test(value)) return false;
  const parts = value.split('@');
  return (
    parts.length === 2 &&
    parts[0].length > 0 &&
    parts[1].includes('.') &&
    !parts[1].startsWith('.') &&
    !parts[1].endsWith('.')
  );
}
const PRIVATE_KEY_HEADER_PATTERN = /^\s*-----BEGIN (RSA )?PRIVATE KEY-----/;

type GoogleServiceAccount = {
  type: 'service_account';
  client_email: string;
  private_key: string;
  project_id?: string;
};

type GoogleClientBundle = {
  speech: SpeechClient;
  translation: TranslationServiceClient;
};

const MAX_CACHED_CLIENT_BUNDLES = 64;

type CachedClientBundle = { tenantId: string; clients: GoogleClientBundle };

@Injectable()
export class VoiceTranslationService {
  /** LRU (Map insertion order): oldest entry first, evicted entries are closed. */
  private readonly clientCache = new Map<string, CachedClientBundle>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async getSettings(): Promise<VoiceTranslationSettingsResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const row = await this.prisma.voiceTranslationSettings.findFirst({
      where: { tenant_id: tenantId },
    });

    if (!row) {
      return {
        id: '00000000-0000-0000-0000-000000000000',
        targetLanguageCode: DEFAULT_TARGET_LANGUAGE,
        googleProjectId: null,
        googleLocation: DEFAULT_LOCATION,
        hasGoogleCredential: false,
        updatedAt: new Date(0),
      };
    }

    return this.mapSettings(row);
  }

  async updateSettings(
    dto: UpdateVoiceTranslationSettingsDto,
  ): Promise<VoiceTranslationSettingsResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const encryptedCredential =
      dto.googleServiceAccountJson === undefined
        ? undefined
        : dto.googleServiceAccountJson === null
          ? null
          : this.encryptCredential(
              JSON.stringify(
                this.parseServiceAccount(dto.googleServiceAccountJson),
              ),
            );

    const updated = await this.prisma.voiceTranslationSettings.upsert({
      where: { tenant_id: tenantId },
      update: {
        ...(dto.targetLanguageCode !== undefined
          ? {
              target_language_code: normalizeTargetTranslationLanguage(
                dto.targetLanguageCode,
              ),
            }
          : {}),
        ...(dto.googleProjectId !== undefined
          ? { google_project_id: dto.googleProjectId?.trim() || null }
          : {}),
        ...(dto.googleLocation !== undefined
          ? { google_location: dto.googleLocation.trim() || DEFAULT_LOCATION }
          : {}),
        ...(encryptedCredential !== undefined
          ? { google_service_account_encrypted: encryptedCredential }
          : {}),
      },
      create: {
        tenant_id: tenantId,
        target_language_code:
          dto.targetLanguageCode !== undefined
            ? normalizeTargetTranslationLanguage(dto.targetLanguageCode)
            : DEFAULT_TARGET_LANGUAGE,
        google_project_id: dto.googleProjectId?.trim() || null,
        google_location: dto.googleLocation?.trim() || DEFAULT_LOCATION,
        google_service_account_encrypted: encryptedCredential ?? null,
      },
    });

    this.evictClientsOnCredentialChange(tenantId, encryptedCredential);

    return this.mapSettings(updated);
  }

  /**
   * Probes the tenant's own Google credential with a one-word translation.
   * Returns a status code only; provider errors and credentials never leave the server.
   */
  async testConnection(): Promise<IntegrationTestResultDto> {
    const checkedAt = new Date();
    const tenantId = await this.tenantContext.getTenantId();
    const settings = await this.findProviderSettings(tenantId);
    if (!settings?.google_service_account_encrypted) {
      return { status: 'not_configured', code: 'not_configured', checkedAt };
    }

    let credentials: GoogleServiceAccount;
    try {
      credentials = this.parseServiceAccount(
        this.decryptCredential(settings.google_service_account_encrypted),
      );
    } catch {
      return { status: 'error', code: 'credential_invalid', checkedAt };
    }
    const projectId = settings.google_project_id ?? credentials.project_id;
    if (!projectId) {
      return { status: 'error', code: 'project_id_missing', checkedAt };
    }

    try {
      const { translation } = this.getOrCreateClients(
        tenantId,
        credentials,
        projectId,
      );
      await translation.translateText({
        parent: `projects/${projectId}/locations/${settings.google_location || DEFAULT_LOCATION}`,
        targetLanguageCode: 'en',
        contents: ['Hallo'],
        mimeType: 'text/plain',
      });
      return { status: 'ok', code: 'ok', checkedAt };
    } catch {
      return { status: 'error', code: 'provider_rejected', checkedAt };
    }
  }

  async getTargetLanguageCode(tenantId: string): Promise<string> {
    const settings = await this.prisma.voiceTranslationSettings.findFirst({
      where: { tenant_id: tenantId },
      select: { target_language_code: true },
    });
    return settings?.target_language_code ?? DEFAULT_TARGET_LANGUAGE;
  }

  async translateVoiceNote(
    request: VoiceTranslationRequest,
  ): Promise<VoiceTranslationResult> {
    const context = await this.loadProviderContext(request.sourceLanguageCode);
    const { originalText, detectedLanguageCode } = await this.recognizeSpeech(
      request,
      context,
    );
    const sourceLanguage = context.sourceLanguageCode;
    const targetLanguage = normalizeTargetTranslationLanguage(
      request.targetLanguageCode,
    );
    const { translation } = context.clients;
    const { projectId, location } = context;

    if (!originalText) {
      return {
        originalText: '',
        translatedText: '',
        sourceLanguageCode: sourceLanguage,
        targetLanguageCode: targetLanguage,
        detectedLanguageCode,
        provider: PROVIDER_NAME,
        model: MODEL_NAME,
      };
    }

    const normalizedDetectedLanguage = detectedLanguageCode
      ? normalizeTargetTranslationLanguage(detectedLanguageCode)
      : undefined;
    const normalizedSourceLanguage =
      normalizedDetectedLanguage ??
      normalizeTargetTranslationLanguage(sourceLanguage);

    if (normalizedSourceLanguage === targetLanguage) {
      return {
        originalText,
        translatedText: originalText,
        sourceLanguageCode: sourceLanguage,
        targetLanguageCode: targetLanguage,
        detectedLanguageCode,
        provider: PROVIDER_NAME,
        model: MODEL_NAME,
      };
    }

    const [translationResponse] = await translation.translateText({
      parent: `projects/${projectId}/locations/${location}`,
      targetLanguageCode: targetLanguage,
      contents: [originalText],
      mimeType: 'text/plain',
    });

    const translatedText =
      translationResponse.translations?.[0]?.translatedText?.trim() ??
      originalText;

    return {
      originalText,
      translatedText,
      sourceLanguageCode: sourceLanguage,
      targetLanguageCode: targetLanguage,
      detectedLanguageCode,
      provider: PROVIDER_NAME,
      model: MODEL_NAME,
    };
  }

  /**
   * Speech-only path for the advisor command surface. Returns the transcript
   * and never translates or forwards the text to another provider.
   */
  async transcribeVoiceNote(
    request: Omit<VoiceTranslationRequest, 'targetLanguageCode'>,
  ): Promise<VoiceTranscriptResult> {
    const context = await this.loadProviderContext(request.sourceLanguageCode);
    const { originalText, detectedLanguageCode } = await this.recognizeSpeech(
      request,
      context,
    );
    return {
      transcript: originalText,
      sourceLanguageCode: context.sourceLanguageCode,
      detectedLanguageCode,
      provider: PROVIDER_NAME,
      model: MODEL_NAME,
    };
  }

  private findProviderSettings(tenantId: string) {
    return this.prisma.voiceTranslationSettings.findFirst({
      where: { tenant_id: tenantId },
      select: {
        google_project_id: true,
        google_location: true,
        google_service_account_encrypted: true,
      },
    });
  }

  private async loadProviderContext(sourceLanguageCode: string): Promise<{
    clients: GoogleClientBundle;
    projectId: string;
    location: string;
    sourceLanguageCode: string;
  }> {
    const tenantId = await this.tenantContext.getTenantId();
    const settings = await this.findProviderSettings(tenantId);

    if (!settings?.google_service_account_encrypted) {
      throw new ServiceUnavailableException(
        'Google voice translation credential is not configured.',
      );
    }

    const credentials = this.decryptCredential(
      settings.google_service_account_encrypted,
    );
    const parsed = this.parseServiceAccount(credentials);
    const projectId = settings.google_project_id ?? parsed.project_id;
    if (!projectId) {
      throw new ServiceUnavailableException(
        'Google project id is required for voice translation.',
      );
    }

    return {
      clients: this.getOrCreateClients(tenantId, parsed, projectId),
      projectId,
      location: settings.google_location || DEFAULT_LOCATION,
      sourceLanguageCode: normalizeLanguageCode(sourceLanguageCode),
    };
  }

  private async recognizeSpeech(
    request: Pick<VoiceTranslationRequest, 'audioBuffer' | 'mimeType'>,
    context: {
      clients: GoogleClientBundle;
      sourceLanguageCode: string;
    },
  ): Promise<{ originalText: string; detectedLanguageCode?: string }> {
    const { speech } = context.clients;
    const requestEncoding = toRecognitionEncoding(request.mimeType);
    const [recognizeOperation] = await speech.longRunningRecognize({
      config: {
        ...(requestEncoding ? { encoding: requestEncoding } : {}),
        languageCode: context.sourceLanguageCode,
        model: MODEL_NAME,
      },
      audio: {
        content: request.audioBuffer.toString('base64'),
      },
    });
    const [recognizeResponse] =
      (await recognizeOperation.promise()) as unknown as [
        {
          results?: Array<{
            alternatives?: Array<{ transcript?: string }>;
            languageCode?: string;
          }>;
        },
      ];

    const originalText =
      recognizeResponse.results
        ?.flatMap((r) => r.alternatives ?? [])
        .map((a) => a.transcript ?? '')
        .join(' ')
        .trim() ?? '';

    return {
      originalText,
      detectedLanguageCode:
        recognizeResponse.results?.[0]?.languageCode ?? undefined,
    };
  }

  private mapSettings(row: {
    id: string;
    target_language_code: string;
    google_project_id: string | null;
    google_location: string;
    google_service_account_encrypted: string | null;
    updatedAt: Date;
  }): VoiceTranslationSettingsResponseDto {
    return {
      id: row.id,
      targetLanguageCode: row.target_language_code,
      googleProjectId: row.google_project_id,
      googleLocation: row.google_location,
      hasGoogleCredential: Boolean(row.google_service_account_encrypted),
      updatedAt: row.updatedAt,
    };
  }

  private getEncryptionKey(): Buffer {
    const raw = process.env.SECRET_ENCRYPTION_KEY;
    if (!raw) {
      throw new InternalServerErrorException(
        'SECRET_ENCRYPTION_KEY is required to store Google credentials.',
      );
    }
    const key = Buffer.from(raw, 'base64');
    if (key.length !== 32) {
      throw new InternalServerErrorException(
        'SECRET_ENCRYPTION_KEY must be a base64-encoded 32-byte key.',
      );
    }
    return key;
  }

  private encryptCredential(value: string): string {
    const key = this.getEncryptionKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([
      cipher.update(value, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
  }

  private decryptCredential(value: string): string {
    const key = this.getEncryptionKey();
    const [version, ivB64, tagB64, encryptedB64] = value.split(':');
    if (version !== 'v1' || !ivB64 || !tagB64 || !encryptedB64) {
      throw new ServiceUnavailableException(
        'Stored Google credential format is invalid.',
      );
    }
    const iv = Buffer.from(ivB64, 'base64');
    const tag = Buffer.from(tagB64, 'base64');
    const encrypted = Buffer.from(encryptedB64, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const clear = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return clear.toString('utf8');
  }

  private parseServiceAccount(raw: string): GoogleServiceAccount {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new BadRequestException('Google service account JSON is invalid.');
    }

    const record =
      parsed && typeof parsed === 'object'
        ? (parsed as Record<string, unknown>)
        : null;
    if (
      !record ||
      record.type !== 'service_account' ||
      typeof record.client_email !== 'string' ||
      !isServiceAccountEmail(record.client_email) ||
      typeof record.private_key !== 'string' ||
      !PRIVATE_KEY_HEADER_PATTERN.test(record.private_key)
    ) {
      throw new BadRequestException(
        'Google service account JSON must be a service_account key with client_email and private_key.',
      );
    }

    // Allowlist: only these fields ever reach google-auth-library.
    return {
      type: 'service_account',
      client_email: record.client_email,
      private_key: record.private_key,
      ...(typeof record.project_id === 'string'
        ? { project_id: record.project_id }
        : {}),
    };
  }

  private getOrCreateClients(
    tenantId: string,
    credentials: GoogleServiceAccount,
    projectId: string,
  ): GoogleClientBundle {
    const cacheKey = createHash('sha256')
      .update(JSON.stringify({ tenantId, credentials, projectId }))
      .digest('hex');
    const existing = this.clientCache.get(cacheKey);
    if (existing) {
      this.clientCache.delete(cacheKey);
      this.clientCache.set(cacheKey, existing);
      return existing.clients;
    }

    const clients = {
      speech: new SpeechClient({ credentials, projectId }),
      translation: new TranslationServiceClient({ credentials, projectId }),
    };
    this.clientCache.set(cacheKey, { tenantId, clients });
    while (this.clientCache.size > MAX_CACHED_CLIENT_BUNDLES) {
      const oldest = this.clientCache.keys().next();
      if (oldest.done) break;
      this.evictClients(oldest.value);
    }
    return clients;
  }

  private evictClientsOnCredentialChange(
    tenantId: string,
    encryptedCredential: string | null | undefined,
  ): void {
    if (encryptedCredential !== undefined) {
      this.evictTenantClients(tenantId);
    }
  }

  private evictTenantClients(tenantId: string): void {
    for (const [cacheKey, entry] of [...this.clientCache]) {
      if (entry.tenantId === tenantId) {
        this.evictClients(cacheKey);
      }
    }
  }

  private evictClients(cacheKey: string): void {
    const entry = this.clientCache.get(cacheKey);
    if (!entry) return;
    this.clientCache.delete(cacheKey);
    for (const client of [entry.clients.speech, entry.clients.translation]) {
      void Promise.resolve()
        .then(() => client.close())
        .catch(() => undefined);
    }
  }
}
