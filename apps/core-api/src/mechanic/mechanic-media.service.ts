import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, WorkshopMediaUrlStrategy } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateMediaDto, RequestMediaUploadDto } from './dto/media.dto.js';
import type {
  MechanicTaskMediaDto,
  MediaUploadPolicyDto,
  WorkshopMediaDto,
} from './dto/media.dto.js';
import { mechanicFindingMediaPurposeFilter } from '../workshop/workshop-media-purpose.helpers.js';
import { MECHANIC_MEDIA_NOT_REMOVABLE } from './mechanic-error-codes.js';
import { findSentMechanicFindingMediaIds } from './mechanic-latest-finding.js';
import { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES } from './dto/media.dto.js';
import {
  IMAGE_MIME_TYPES,
  MechanicMediaStorage,
} from './mechanic-media.storage.js';
import { MechanicSiteAccessService } from './mechanic-site-access.service.js';
import {
  assertOrderNotCancelled,
  assertTaskAccessible,
  assertTaskAccessibleAndNotDone,
  assertTaskRecordOpen,
} from './mechanic-task-access.js';

/** Object name below the task prefix: server-generated UUID plus optional extension. */
const MEDIA_OBJECT_NAME_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\.[a-z0-9]{2,5})?$/;

@Injectable()
export class MechanicMediaService {
  /**
   * Cached on first use; undefined when the env var is absent (e.g. during
   * OpenAPI generation).  Methods that actually need the bucket call
   * `getWorkshopMediaBucket()` which throws lazily so the app can still start
   * without this var set.
   */
  private readonly workshopMediaBucket: string | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly mediaStorage: MechanicMediaStorage,
    private readonly siteAccess: MechanicSiteAccessService,
  ) {
    this.workshopMediaBucket = process.env.WORKSHOP_MEDIA_BUCKET;
  }

  /** Returns the configured bucket name or throws at call time (not startup). */
  private getWorkshopMediaBucket(): string {
    if (!this.workshopMediaBucket) {
      throw new InternalServerErrorException(
        'WORKSHOP_MEDIA_BUCKET environment variable is not configured.',
      );
    }
    return this.workshopMediaBucket;
  }
  // ─── Media Upload Policy ───────────────────────────────────────────────────

  /**
   * Generates a short-lived GCS presigned POST upload policy for direct-to-
   * storage upload (ADR-0014 §7.1).
   *
   * The client must call `POST /media` after successfully uploading to
   * persist the metadata (ADR-0014 §7.2).
   */
  async createMediaUploadPolicy(
    mechanicId: string,
    taskId: string,
    dto: RequestMediaUploadDto,
  ): Promise<MediaUploadPolicyDto> {
    const tenantId = await this.tenantContext.getTenantId();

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

    assertTaskAccessibleAndNotDone(
      task,
      taskId,
      mechanicId,
      await this.siteAccess.memberSiteIds(),
    );

    const policy = await this.mediaStorage.generateUploadPolicy({
      tenantId,
      orderId: task.workshop_order_id,
      taskId,
      mimeType: dto.mimeType,
      sizeBytes: dto.sizeBytes,
      filename: dto.filename,
    });

    return {
      uploadUrl: policy.uploadUrl,
      formFields: policy.formFields,
      storageBucket: policy.storageBucket,
      storageKey: policy.storageKey,
      expiresAt: policy.expiresAt.toISOString(),
    } satisfies MediaUploadPolicyDto;
  }

  // ─── Media Metadata Persist ────────────────────────────────────────────────

  /**
   * Persists `WorkshopMedia` metadata after a successful direct upload.
   *
   * Media metadata is stored only after the upload policy was successfully
   * used and the client confirms the upload.  File blobs are never written
   * to Postgres (ADR-0014 §7.1).
   */
  async saveMediaMetadata(
    mechanicId: string,
    taskId: string,
    dto: CreateMediaDto,
  ): Promise<WorkshopMediaDto> {
    const tenantId = await this.tenantContext.getTenantId();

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

    assertTaskAccessibleAndNotDone(
      task,
      taskId,
      mechanicId,
      await this.siteAccess.memberSiteIds(),
    );

    // Validate that the client-supplied bucket and key refer to the expected
    // tenant/order/task-scoped location.  This prevents callers from pointing
    // WorkshopMedia records at arbitrary buckets or objects outside their scope
    // (ADR-0014 §7.2 security).
    if (dto.storageBucket !== this.getWorkshopMediaBucket()) {
      throw new BadRequestException(
        `Invalid storage bucket. Expected "${this.getWorkshopMediaBucket()}".`,
      );
    }
    const expectedKeyPrefix = `tenants/${tenantId}/orders/${task.workshop_order_id}/tasks/${taskId}/`;
    if (
      !dto.storageKey.startsWith(expectedKeyPrefix) ||
      !MEDIA_OBJECT_NAME_PATTERN.test(
        dto.storageKey.slice(expectedKeyPrefix.length),
      )
    ) {
      throw new BadRequestException(
        `Invalid storage key. Key must be "${expectedKeyPrefix}<uuid>[.ext]".`,
      );
    }

    // Enforce the same per-MIME-type size caps used by the upload policy endpoint.
    const isImage = IMAGE_MIME_TYPES.has(dto.mimeType);
    const hardCap = isImage ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES;
    if (dto.sizeBytes > hardCap) {
      throw new BadRequestException(
        `Reported file size ${dto.sizeBytes} bytes exceeds the maximum allowed for ${dto.mimeType} (${hardCap} bytes).`,
      );
    }

    const media = await this.prisma.workshopMedia.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: task.workshop_order_id,
        workshop_task_id: taskId,
        uploaded_by_employee_id: mechanicId,
        storage_bucket: dto.storageBucket,
        storage_key: dto.storageKey,
        url_strategy: WorkshopMediaUrlStrategy.SIGNED,
        mime_type: dto.mimeType,
        size_bytes: dto.sizeBytes,
        duration_seconds:
          dto.durationSeconds != null
            ? new Prisma.Decimal(dto.durationSeconds)
            : null,
        caption: dto.caption ?? null,
      },
    });

    // The Prisma dashboard-realtime extension emits WORKSHOP_MEDIA CREATED
    // automatically for this create; no manual emit is needed.

    return {
      id: media.id,
      workshopOrderId: media.workshop_order_id,
      workshopTaskId: media.workshop_task_id,
      uploadedByEmployeeId: media.uploaded_by_employee_id,
      storageBucket: media.storage_bucket,
      storageKey: media.storage_key,
      urlStrategy: media.url_strategy,
      mimeType: media.mime_type,
      sizeBytes: media.size_bytes,
      durationSeconds: media.duration_seconds
        ? Number(media.duration_seconds)
        : null,
      caption: media.caption,
      createdAt: media.createdAt,
      updatedAt: media.updatedAt,
    } satisfies WorkshopMediaDto;
  }

  // ─── Task Media (list / remove) ────────────────────────────────────────────

  /**
   * Every photo and video of the task, whoever uploaded it, so it survives a
   * reload and a handover to another mechanic (AUT-3208).
   */
  async listTaskMedia(
    mechanicId: string,
    taskId: string,
  ): Promise<MechanicTaskMediaDto[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const task = await this.loadTask(tenantId, taskId);
    assertTaskAccessible(
      task,
      taskId,
      mechanicId,
      await this.siteAccess.memberSiteIds(),
    );
    assertOrderNotCancelled(task.workshop_order, taskId);

    const rows = await this.prisma.workshopMedia.findMany({
      where: {
        tenant_id: tenantId,
        workshop_task_id: taskId,
        workshop_order_id: task.workshop_order_id,
        purpose: mechanicFindingMediaPurposeFilter(),
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        mime_type: true,
        storage_bucket: true,
        storage_key: true,
      },
    });
    const sent = new Set(
      await findSentMechanicFindingMediaIds(this.prisma, tenantId, taskId),
    );

    return Promise.all(
      rows.map(async (row) => ({
        id: row.id,
        mimeType: row.mime_type,
        url: await this.mediaStorage
          .generateSignedReadUrl(
            row.storage_bucket,
            row.storage_key,
            row.mime_type,
          )
          .catch(() => null),
        sent: sent.has(row.id),
      })),
    );
  }

  /** Removes a photo that no finding carries yet; sent ones are evidence and stay. */
  async removeTaskMedia(
    mechanicId: string,
    taskId: string,
    mediaId: string,
  ): Promise<void> {
    const tenantId = await this.tenantContext.getTenantId();
    const task = await this.loadTask(tenantId, taskId);
    assertTaskAccessibleAndNotDone(
      task,
      taskId,
      mechanicId,
      await this.siteAccess.memberSiteIds(),
    );
    assertOrderNotCancelled(task.workshop_order, taskId);

    const media = await this.prisma.workshopMedia.findFirst({
      where: {
        id: mediaId,
        tenant_id: tenantId,
        workshop_task_id: taskId,
        workshop_order_id: task.workshop_order_id,
        purpose: mechanicFindingMediaPurposeFilter(),
      },
      select: { storage_bucket: true, storage_key: true },
    });
    if (!media) {
      throw new NotFoundException('Media not found for this task.');
    }
    const sent = await findSentMechanicFindingMediaIds(
      this.prisma,
      tenantId,
      taskId,
    );
    if (sent.includes(mediaId)) {
      throw new ConflictException({
        code: MECHANIC_MEDIA_NOT_REMOVABLE,
        message: 'The photo was already sent with a finding.',
      });
    }

    await this.prisma.$transaction(async (tx) => {
      // AUT-3203: the record of a finished task or closed order is read-only.
      await assertTaskRecordOpen(tx, tenantId, taskId);
      await tx.workshopMedia.delete({
        where: { id: mediaId, tenant_id: tenantId },
      });
    });
    await this.mediaStorage.deleteObjectIfExists(
      media.storage_bucket,
      media.storage_key,
    );
  }

  private loadTask(tenantId: string, taskId: string) {
    return this.prisma.workshopTask.findFirst({
      where: { id: taskId, tenant_id: tenantId },
      select: {
        id: true,
        bay_id: true,
        status: true,
        mechanic_id: true,
        workshop_order_id: true,
        workshop_order: {
          select: {
            mechanic_id: true,
            bay_id: true,
            site_id: true,
            status: true,
            aborted_at: true,
          },
        },
      },
    });
  }
}
