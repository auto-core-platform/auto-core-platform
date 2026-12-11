import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { MechanicMediaStorage } from '../mechanic/mechanic-media.storage.js';
import {
  assertTyreStorageRead,
  assertTyreStorageWrite,
} from '../tyre-storage/tyre-storage-access.js';
import { assertMcpWorkshopMediaUploadDeclared } from '../workshop/workshop-check-in-media-validation.js';
import { CHECK_IN_ERROR_CODES } from '../workshop/workshop-check-in.rules.js';
import { ORDER_TYRE_MEDIA_LIMIT } from './tyre-measurement-media-scope.js';
import {
  normalizeTyrePhoto,
  resolveUploadId,
  signedPreviewUrl,
} from './tyre-measurement-photo.js';
import type {
  OrderTyreMediaItemDto,
  OrderTyreMediaListDto,
} from './tyre-measurement.dto.js';

const mediaSelect = {
  id: true,
  mime_type: true,
  size_bytes: true,
  storage_bucket: true,
  storage_key: true,
  tenant_id: true,
  site_id: true,
} as const;

type MediaRow = {
  id: string;
  mime_type: string;
  size_bytes: number;
  storage_bucket: string;
  storage_key: string;
  tenant_id: string;
  site_id: string;
};

/** Wheel photos taken while storing a tyre set at the counter (no work order). Tenant and site scoped. */
@Injectable()
export class TyreStorageMediaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly mediaStorage: MechanicMediaStorage,
  ) {}

  async upload(input: {
    file: Express.Multer.File | undefined;
    clientUploadId?: string;
  }): Promise<{ created: boolean; item: OrderTyreMediaItemDto }> {
    assertTyreStorageWrite(this.tenantContext);
    const file = input.file;
    if (!file?.buffer?.length) {
      throw new BadRequestException('Multipart field "file" is required.');
    }
    const id = resolveUploadId(input.clientUploadId);
    assertMcpWorkshopMediaUploadDeclared(
      file.mimetype || 'application/octet-stream',
      file.size,
    );
    const bytes = await normalizeTyrePhoto(file.buffer);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();

    const existing = await this.prisma.tyreStorageMedia.findFirst({
      where: { tenant_id: tenantId, id },
      select: mediaSelect,
    });
    if (existing) {
      if (existing.site_id !== siteId) {
        throw new ConflictException({
          code: CHECK_IN_ERROR_CODES.UPLOAD_ID_REUSED,
          message: 'client_upload_id was already used for different media.',
        });
      }
      return { created: false, item: await this.toDto(existing) };
    }

    const stored = await this.mediaStorage.uploadTyreStoragePhoto({
      tenantId,
      bytes,
      mimeType: 'image/jpeg',
      objectId: randomUUID(),
    });
    try {
      const row = await this.prisma.tyreStorageMedia.create({
        data: {
          id,
          tenant_id: tenantId,
          site_id: siteId,
          uploaded_by_user_id:
            this.tenantContext.getAuthenticatedUser()?.userId ?? null,
          storage_bucket: stored.storageBucket,
          storage_key: stored.storageKey,
          mime_type: 'image/jpeg',
          size_bytes: bytes.length,
        },
        select: mediaSelect,
      });
      return { created: true, item: await this.toDto(row) };
    } catch (error) {
      await this.mediaStorage
        .deleteObjectIfExists(stored.storageBucket, stored.storageKey)
        .catch(() => undefined);
      throw error;
    }
  }

  /** Photos stored with the measurements of one tyre set (shown on the set detail). */
  async listForSet(tyreSetId: string): Promise<OrderTyreMediaListDto> {
    assertTyreStorageRead(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const rows = await this.prisma.tyreStorageMedia.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        wheel_readings: {
          some: {
            tenant_id: tenantId,
            measurement: { tenant_id: tenantId, tyre_set_id: tyreSetId },
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: ORDER_TYRE_MEDIA_LIMIT,
      select: mediaSelect,
    });
    return { data: await Promise.all(rows.map((row) => this.toDto(row))) };
  }

  private async toDto(row: MediaRow): Promise<OrderTyreMediaItemDto> {
    const preview_url = await signedPreviewUrl(this.mediaStorage, row);
    return {
      id: row.id,
      purpose: 'GENERAL',
      mime_type: row.mime_type,
      size_bytes: row.size_bytes,
      preview_url,
      processing_status: 'READY',
    };
  }
}
