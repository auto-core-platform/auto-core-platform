import {
  BadRequestException,
  BadGatewayException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, WorkshopTaskStatus } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { VoiceTranslationService } from '../voice-translation/voice-translation.service.js';
import {
  ALLOWED_VOICE_NOTE_MIME_TYPES,
  MAX_VOICE_NOTE_BYTES,
  MAX_VOICE_NOTE_DURATION_SECONDS,
  MIN_VOICE_NOTE_BYTES,
  type VoiceNoteDraftResponseDto,
} from './dto/voice-note.dto.js';
import { readAudioDurationSeconds } from './audio-duration.js';
import { MechanicSiteAccessService } from './mechanic-site-access.service.js';
import { assertTaskAccessible } from './mechanic-task-access.js';
import { RateLimitStore } from './rate-limit/rate-limit.store.js';

/**
 * Rate-limit configuration for the voice-note upload endpoint.
 * Configurable via environment variables (ADR-0014 §5.3 guardrails).
 *
 * VOICE_NOTE_RATE_LIMIT_MAX            — max uploads per mechanic per window (default 10)
 * VOICE_NOTE_RATE_LIMIT_TTL_SECONDS    — sliding-window length in seconds (default 60)
 */
function getVoiceNoteRateLimitConfig(): { max: number; ttlMs: number } {
  const max = parseInt(process.env.VOICE_NOTE_RATE_LIMIT_MAX ?? '10', 10);
  const ttlSeconds = parseInt(
    process.env.VOICE_NOTE_RATE_LIMIT_TTL_SECONDS ?? '60',
    10,
  );
  return {
    max: Number.isFinite(max) && max > 0 ? max : 10,
    ttlMs:
      Number.isFinite(ttlSeconds) && ttlSeconds > 0
        ? ttlSeconds * 1000
        : 60_000,
  };
}

const VOICE_NOTE_EXTENSION_BY_MIME_TYPE: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
};

function getVoiceNoteFilename(
  file: Express.Multer.File,
  mimeType: string,
): string {
  const originalName = file.originalname?.trim();
  if (
    originalName &&
    originalName !== 'blob' &&
    /\.[a-z0-9]+$/i.test(originalName)
  ) {
    return originalName;
  }

  const extension = VOICE_NOTE_EXTENSION_BY_MIME_TYPE[mimeType] ?? 'bin';
  return `voice-note.${extension}`;
}

@Injectable()
export class MechanicVoiceNoteService {
  private readonly logger = new Logger(MechanicVoiceNoteService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly voiceTranslationService: VoiceTranslationService,
    @Inject(RateLimitStore) private readonly rateLimitStore: RateLimitStore,
    private readonly siteAccess: MechanicSiteAccessService,
  ) {}

  async uploadVoiceNote(
    mechanicId: string,
    taskId: string,
    file: Express.Multer.File,
  ): Promise<VoiceNoteDraftResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();

    await this.checkVoiceNoteRateLimit(mechanicId, tenantId);
    await this.validateTaskForUpload(taskId, tenantId, mechanicId);
    const normalizedMime = this.validateAudioFile(file);

    // Log safe operational metadata only — never log audio content or transcript text.
    // ADR-0014 §5.3 — Observability without content logging.
    this.logger.log(
      `voice_note_start tenantId=${tenantId} taskId=${taskId} bytes=${file.buffer.length} mimeType=${normalizedMime}`,
    );

    const { sourceLanguageCode, targetLanguageCode } =
      await this.resolveVoiceNoteLanguages(tenantId, mechanicId);

    const startedAt = Date.now();
    const result = await this.executeVoiceNoteTranslation({
      file,
      normalizedMime,
      sourceLanguageCode,
      targetLanguageCode,
      tenantId,
      taskId,
      startedAt,
    });

    const { originalText, translatedText } =
      this.validateVoiceNoteResult(result);

    const draftId = await this.saveVoiceNoteDraft({
      tenantId,
      taskId,
      mechanicId,
      result,
      originalText,
      translatedText,
    });

    const latencyMs = Date.now() - startedAt;
    // Log only safe operational metadata — never log draft.text (transcript content).
    // ADR-0014 §5.3 — Observability without content logging.
    this.logger.log(
      `voice_note_success tenantId=${tenantId} taskId=${taskId} provider=${result.provider} model=${result.model} latencyMs=${latencyMs} durationSeconds=${result.durationSeconds ?? 'unknown'}`,
    );

    return {
      draftId,
      text: translatedText,
      originalText,
      sourceLanguageCode: result.sourceLanguageCode,
      targetLanguageCode: result.targetLanguageCode,
      detectedLanguage: result.detectedLanguageCode,
      provider: result.provider,
      model: result.model,
      durationSeconds: result.durationSeconds,
    } satisfies VoiceNoteDraftResponseDto;
  }

  private async validateTaskForUpload(
    taskId: string,
    tenantId: string,
    mechanicId: string,
  ): Promise<void> {
    const task = await this.prisma.workshopTask.findFirst({
      where: { id: taskId, tenant_id: tenantId },
      select: {
        id: true,
        bay_id: true,
        status: true,
        mechanic_id: true,
        workshop_order_id: true,
        workshop_order: {
          select: { mechanic_id: true, bay_id: true, site_id: true },
        },
      },
    });

    assertTaskAccessible(
      task,
      taskId,
      mechanicId,
      await this.siteAccess.memberSiteIds(),
    );

    if (task.status === WorkshopTaskStatus.DONE) {
      throw new ForbiddenException(
        'Cannot upload voice notes for a completed task.',
      );
    }
  }

  private validateAudioFile(file: Express.Multer.File): string {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new UnprocessableEntityException(
        'Audio file must not be empty. Include an audio file in the "audio" field.',
      );
    }

    if (file.buffer.length < MIN_VOICE_NOTE_BYTES) {
      throw new UnprocessableEntityException(
        `Audio file is too small (${file.buffer.length} bytes). The recording appears to be empty or silent.`,
      );
    }

    if (file.buffer.length > MAX_VOICE_NOTE_BYTES) {
      throw new UnprocessableEntityException(
        `Audio file size ${file.buffer.length} bytes exceeds the maximum of ${MAX_VOICE_NOTE_BYTES} bytes (25 MiB).`,
      );
    }

    const normalizedMime = (file.mimetype ?? '')
      .split(';')[0]
      .trim()
      .toLowerCase();

    if (!ALLOWED_VOICE_NOTE_MIME_TYPES.has(normalizedMime)) {
      throw new UnprocessableEntityException(
        `Unsupported audio format "${file.mimetype}". Allowed formats: ${[...ALLOWED_VOICE_NOTE_MIME_TYPES].join(', ')}.`,
      );
    }

    const parsedDurationSeconds = readAudioDurationSeconds(
      file.buffer,
      normalizedMime,
    );
    if (
      parsedDurationSeconds !== undefined &&
      parsedDurationSeconds > MAX_VOICE_NOTE_DURATION_SECONDS
    ) {
      file.buffer.fill(0);
      throw new UnprocessableEntityException(
        `Audio recording duration ${parsedDurationSeconds.toFixed(1)}s exceeds the maximum of ${MAX_VOICE_NOTE_DURATION_SECONDS}s.`,
      );
    }

    return normalizedMime;
  }

  private async resolveVoiceNoteLanguages(
    tenantId: string,
    mechanicId: string,
  ): Promise<{ sourceLanguageCode: string; targetLanguageCode: string }> {
    const employee = await this.prisma.employee.findFirst({
      where: {
        id: mechanicId,
        tenant_id: tenantId,
        role: 'MECHANIC',
      },
      select: { mother_language_code: true },
    });
    const targetLanguageCode =
      await this.voiceTranslationService.getTargetLanguageCode(tenantId);
    const sourceLanguageCode =
      employee?.mother_language_code || targetLanguageCode;
    return { sourceLanguageCode, targetLanguageCode };
  }

  private async executeVoiceNoteTranslation(params: {
    file: Express.Multer.File;
    normalizedMime: string;
    sourceLanguageCode: string;
    targetLanguageCode: string;
    tenantId: string;
    taskId: string;
    startedAt: number;
  }): Promise<{
    originalText: string;
    translatedText: string;
    sourceLanguageCode: string;
    targetLanguageCode: string;
    detectedLanguageCode?: string;
    provider: string;
    model: string;
    durationSeconds?: number;
  }> {
    const {
      file,
      normalizedMime,
      sourceLanguageCode,
      targetLanguageCode,
      tenantId,
      taskId,
      startedAt,
    } = params;

    try {
      const result = await this.voiceTranslationService.translateVoiceNote({
        audioBuffer: file.buffer,
        filename: getVoiceNoteFilename(file, normalizedMime),
        mimeType: normalizedMime,
        sourceLanguageCode,
        targetLanguageCode,
      });
      // Zero out the audio buffer immediately after successful transcription.
      // ADR-0014 §5.3 — Audio retention minimisation.
      file.buffer.fill(0);
      return result;
    } catch (error) {
      // Zero out the audio buffer immediately to release sensitive data.
      // ADR-0014 §5.3 — Audio retention minimisation.
      file.buffer.fill(0);

      const latencyMs = Date.now() - startedAt;
      const failureClass = error instanceof Error ? error.name : 'UnknownError';

      // Log only safe metadata — no transcript text, no audio content.
      this.logger.warn(
        `voice_note_failure tenantId=${tenantId} taskId=${taskId} latencyMs=${latencyMs} failureClass=${failureClass}`,
      );

      if (error instanceof BadRequestException) {
        throw new UnprocessableEntityException(error.message);
      }
      if (
        error instanceof ServiceUnavailableException ||
        error instanceof HttpException
      ) {
        throw error;
      }
      throw new BadGatewayException(
        'Voice-note transcription failed due to an upstream provider error. Please try again.',
      );
    }
  }

  private validateVoiceNoteResult(result: {
    originalText?: string;
    translatedText?: string;
    durationSeconds?: number;
  }): { originalText: string; translatedText: string } {
    const originalText = result.originalText ?? result.translatedText ?? '';
    const translatedText = result.translatedText ?? result.originalText ?? '';

    if (
      result.durationSeconds !== undefined &&
      result.durationSeconds !== null &&
      result.durationSeconds > MAX_VOICE_NOTE_DURATION_SECONDS
    ) {
      throw new UnprocessableEntityException(
        `Audio recording duration ${result.durationSeconds.toFixed(1)}s exceeds the maximum of ${MAX_VOICE_NOTE_DURATION_SECONDS}s.`,
      );
    }

    if (!originalText || originalText.trim().length === 0) {
      throw new UnprocessableEntityException(
        'Voice note appears to be silent - no speech was detected in the recording.',
      );
    }

    return { originalText, translatedText };
  }

  private async saveVoiceNoteDraft(params: {
    tenantId: string;
    taskId: string;
    mechanicId: string;
    result: {
      sourceLanguageCode: string;
      targetLanguageCode: string;
      provider: string;
      model: string;
      durationSeconds?: number;
    };
    originalText: string;
    translatedText: string;
  }): Promise<string> {
    const {
      tenantId,
      taskId,
      mechanicId,
      result,
      originalText,
      translatedText,
    } = params;

    const savedDraft = await this.prisma.workshopVoiceNoteDraft.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: taskId,
        mechanic_employee_id: mechanicId,
        status: 'PENDING',
        source_language_code: result.sourceLanguageCode,
        target_language_code: result.targetLanguageCode,
        original_text: originalText,
        translated_text: translatedText,
        provider: result.provider,
        model: result.model,
        duration_seconds:
          result.durationSeconds != null
            ? new Prisma.Decimal(result.durationSeconds)
            : null,
      },
      select: { id: true },
    });

    return savedDraft.id;
  }

  /**
   * Enforces a per-mechanic sliding-window rate limit for voice-note uploads.
   *
   * Limit and window are read from environment variables at runtime so that
   * operators can tune them without a code deploy. The injected store is shared
   * across Cloud Run instances.
   *
   * Throws HTTP 429 when the mechanic has exceeded the allowed number of
   * uploads within the current window.
   *
   * ADR-0014 §5.3 — rate and abuse controls.
   */
  private async checkVoiceNoteRateLimit(
    mechanicId: string,
    tenantId: string,
  ): Promise<void> {
    const window = getVoiceNoteRateLimitConfig();
    const decision = await this.rateLimitStore.consume(
      { tenantId, mechanicId },
      window,
    );

    if (!decision.allowed) {
      const windowSeconds = Math.ceil(window.ttlMs / 1000);
      throw new HttpException(
        `Voice note rate limit exceeded. Maximum ${window.max} uploads per ${windowSeconds}s window. Retry after ${decision.retryAfterSeconds}s.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}
