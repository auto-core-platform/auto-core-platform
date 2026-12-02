import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { WorkshopMediaPurpose, WorkshopMediaUrlStrategy } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { lockSitesAndAssertActive } from '../site/document-retarget.helpers.js';
import { processUploadImage } from '../common/media/image-processing.js';
import { MechanicMediaStorage } from '../mechanic/mechanic-media.storage.js';
import { assertTyreStorageRead } from '../tyre-storage/tyre-storage-access.js';
import { assertMcpWorkshopMediaUploadDeclared } from '../workshop/workshop-check-in-media-validation.js';
import { resolveCheckInMediaUploaderEmployeeId } from '../workshop/workshop-check-in-media-attribution.js';
import { CHECK_IN_PHOTO_MAIN_LIMITS } from '../workshop/workshop-check-in-photo-limits.js';
import { CHECK_IN_ERROR_CODES } from '../workshop/workshop-check-in.rules.js';
import {
  ORDER_TYRE_MEDIA_LIMIT,
  isOrderTyreGeneralMedia,
  orderTyreMediaScope,
} from './tyre-measurement-media-scope.js';
import type {
  OrderTyreMediaItemDto,
  OrderTyreMediaListDto,
} from './tyre-measurement.dto.js';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const mediaRowSelect = {
  id: true,
  purpose: true,
  mime_type: true,
  size_bytes: true,
  storage_bucket: true,
  storage_key: true,
  check_in_id: true,
  workshop_task_id: true,
  workshop_order_id: true,
} as const;

type MediaRow = {
  id: string;
  purpose: WorkshopMediaPurpose;
  mime_type: string;
  size_bytes: number;
  storage_bucket: string;
  storage_key: string;
  check_in_id: string | null;
  workshop_task_id: string | null;
  workshop_order_id: string;
};

@Injectable()
export class TyreMeasurementMediaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly mediaStorage: MechanicMediaStorage,
  ) {}

  async listForOrder(orderId: string): Promise<OrderTyreMediaListDto> {
    const scope = await this.assertOrderScope(orderId);
    const rows = await this.prisma.workshopMedia.findMany({
      where: {
        tenant_id: scope.tenantId,
        workshop_order_id: orderId,
        mime_type: { startsWith: 'image/' },
        ...orderTyreMediaScope(scope.tenantId, orderId),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: ORDER_TYRE_MEDIA_LIMIT,
      select: mediaRowSelect,
    });
    const data = await Promise.all(rows.map((row) => this.toDto(row)));
    return { data };
  }

  async uploadForOrder(
    orderId: string,
    input: { file: Express.Multer.File | undefined; clientUploadId?: string },
  ): Promise<{ created: boolean; item: OrderTyreMediaItemDto }> {
    const file = input.file;
    if (!file?.buffer?.length) {
      throw new BadRequestException('Multipart field "file" is required.');
    }
    const clientUploadId = this.resolveUploadId(input.clientUploadId);
    const declaredMime = file.mimetype || 'application/octet-stream';
    assertMcpWorkshopMediaUploadDeclared(declaredMime, file.size);

    const processedBytes = await this.normalizePhoto(file.buffer);
    const scope = await this.assertOrderScope(orderId);

    const existing = await this.prisma.workshopMedia.findFirst({
      where: { tenant_id: scope.tenantId, id: clientUploadId },
      select: mediaRowSelect,
    });
    if (existing) {
      return {
        created: false,
        item: await this.assertIdempotentMatch(
          existing,
          scope.tenantId,
          orderId,
        ),
      };
    }

    const uploadedByEmployeeId = await resolveCheckInMediaUploaderEmployeeId(
      this.prisma,
      this.tenantContext,
      scope.tenantId,
    );
    const stored = await this.mediaStorage.uploadOrderPhoto({
      tenantId: scope.tenantId,
      orderId,
      bytes: processedBytes,
      mimeType: 'image/jpeg',
      objectId: randomUUID(),
    });

    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await lockSitesAndAssertActive(tx, scope.tenantId, [scope.siteId]);
        return tx.workshopMedia.create({
          data: {
            id: clientUploadId,
            tenant_id: scope.tenantId,
            workshop_order_id: orderId,
            workshop_task_id: null,
            check_in_id: null,
            uploaded_by_employee_id: uploadedByEmployeeId,
            purpose: WorkshopMediaPurpose.GENERAL,
            storage_bucket: stored.storageBucket,
            storage_key: stored.storageKey,
            url_strategy: WorkshopMediaUrlStrategy.SIGNED,
            mime_type: 'image/jpeg',
            size_bytes: processedBytes.length,
          },
          select: mediaRowSelect,
        });
      });
      return { created: true, item: await this.toDto(row) };
    } catch (error) {
      await this.mediaStorage
        .deleteObjectIfExists(stored.storageBucket, stored.storageKey)
        .catch(() => undefined);
      throw error;
    }
  }

  private resolveUploadId(raw?: string): string {
    const trimmed = raw?.trim();
    if (!trimmed) return randomUUID();
    if (!UUID_RE.test(trimmed)) {
      throw new BadRequestException('client_upload_id must be a valid UUID.');
    }
    return trimmed;
  }

  private async normalizePhoto(buffer: Buffer): Promise<Buffer> {
    try {
      const processed = await processUploadImage(buffer, {
        main: CHECK_IN_PHOTO_MAIN_LIMITS,
      });
      return processed.main.bytes;
    } catch {
      throw new UnprocessableEntityException({
        code: 'TYRE_MEASUREMENT_MEDIA_INVALID',
        message: 'Tyre photo could not be processed.',
      });
    }
  }

  private async assertOrderScope(orderId: string) {
    assertTyreStorageRead(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const order = await this.prisma.workshopOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      select: { id: true },
    });
    if (!order) {
      throw new NotFoundException({
        code: 'TYRE_MEASUREMENT_PARENT_NOT_FOUND',
      });
    }
    return { tenantId, siteId };
  }

  private async assertIdempotentMatch(
    existing: MediaRow,
    tenantId: string,
    orderId: string,
  ): Promise<OrderTyreMediaItemDto> {
    if (
      existing.workshop_order_id !== orderId ||
      !isOrderTyreGeneralMedia(existing, tenantId, orderId)
    ) {
      throw new ConflictException({
        code: CHECK_IN_ERROR_CODES.UPLOAD_ID_REUSED,
        message: 'client_upload_id was already used for different media.',
      });
    }
    return this.toDto(existing);
  }

  private async toDto(row: MediaRow): Promise<OrderTyreMediaItemDto> {
    const preview_url = await this.mediaStorage
      .generateSignedReadUrl(row.storage_bucket, row.storage_key, row.mime_type)
      .catch(() => null);
    return {
      id: row.id,
      purpose: row.purpose,
      mime_type: row.mime_type,
      size_bytes: row.size_bytes,
      preview_url,
      processing_status: 'READY',
    };
  }
}
