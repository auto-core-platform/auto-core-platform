import { randomUUID } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { WorkshopMediaPurpose } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { MechanicMediaStorage } from '../mechanic/mechanic-media.storage.js';
import { resolveEstimateScope } from './workshop-estimate-scope.js';
import {
  type CheckInMediaUploadInput,
  processCheckInMediaBytes,
  validateCheckInMediaUploadRequest,
} from './workshop-check-in-media-upload-request.js';
import {
  type CheckInMediaPersistOutcome,
  checkInMediaRowSelect,
  isSameCheckInUpload,
  persistCheckInMediaInTransaction,
  uploadIdReusedError,
} from './workshop-check-in-media-persist.js';
import { deleteCheckInPhotoInTransaction } from './workshop-check-in-media-delete.js';
import { deleteCheckInStoredPhotoIfUnreferenced } from './workshop-check-in-media-storage-cleanup.js';
import type {
  WorkshopCheckInMediaDeleteResponseDto,
  WorkshopCheckInMediaItemDto,
  WorkshopCheckInMediaListDto,
} from './dto/workshop-check-in-media.dto.js';

export type WorkshopCheckInMediaUploadResult = {
  item: WorkshopCheckInMediaItemDto;
  created: boolean;
};

@Injectable()
export class WorkshopCheckInMediaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly mediaStorage: MechanicMediaStorage,
  ) {}

  async list(orderId: string): Promise<WorkshopCheckInMediaListDto> {
    const { tenantId, siteId } = await resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });

    const checkIn = await this.findCheckInForOrder(tenantId, siteId, orderId);
    if (!checkIn) {
      throw new NotFoundException('Workshop check-in not found');
    }

    const rows = await this.prisma.workshopMedia.findMany({
      where: {
        tenant_id: tenantId,
        check_in_id: checkIn.id,
        purpose: {
          in: [
            WorkshopMediaPurpose.CHECK_IN,
            WorkshopMediaPurpose.CHECK_IN_SIGNATURE,
          ],
        },
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        purpose: true,
        mime_type: true,
        size_bytes: true,
        storage_bucket: true,
        storage_key: true,
      },
    });

    const data = await Promise.all(rows.map((row) => this.toMediaDto(row)));
    return { data };
  }

  async upload(
    orderId: string,
    input: CheckInMediaUploadInput,
  ): Promise<WorkshopCheckInMediaUploadResult> {
    const request = validateCheckInMediaUploadRequest(input);
    const { isSignature, clientUploadId, expectedPurpose } = request;
    const { bytes: processedBytes, mimeType } =
      await processCheckInMediaBytes(request);
    const sizeBytes = processedBytes.length;

    const { tenantId, siteId } = await resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });

    const order = await this.prisma.workshopOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      select: { id: true },
    });
    if (!order) {
      throw new NotFoundException('Workshop order not found');
    }

    const checkInRow = await this.prisma.workshopCheckIn.findFirst({
      where: { tenant_id: tenantId, workshop_order_id: orderId },
      select: { id: true },
    });
    if (!checkInRow) {
      throw new NotFoundException('Workshop check-in not found');
    }

    const existingMedia = await this.prisma.workshopMedia.findFirst({
      where: { tenant_id: tenantId, id: clientUploadId },
      select: checkInMediaRowSelect,
    });
    if (existingMedia) {
      if (
        !isSameCheckInUpload(
          existingMedia,
          checkInRow.id,
          orderId,
          expectedPurpose,
        )
      ) {
        throw uploadIdReusedError();
      }
      return { created: false, item: await this.toMediaDto(existingMedia) };
    }

    const stored = await this.writeToStorage({
      isSignature,
      tenantId,
      orderId,
      checkInId: checkInRow.id,
      bytes: processedBytes,
      mimeType,
      filename: request.file.originalname,
    });

    let uploadOutcome: CheckInMediaPersistOutcome;

    try {
      uploadOutcome = await this.prisma.$transaction((tx) =>
        persistCheckInMediaInTransaction(tx, {
          tenantContext: this.tenantContext,
          tenantId,
          orderId,
          checkInId: checkInRow.id,
          clientUploadId,
          expectedPurpose,
          expectedRevision: input.expectedRevision,
          stored,
          mimeType,
          sizeBytes,
        }),
      );
    } catch (error) {
      await deleteCheckInStoredPhotoIfUnreferenced(
        this.prisma,
        this.mediaStorage,
        tenantId,
        stored.storageBucket,
        stored.storageKey,
      );
      throw error;
    }

    const cleanupObjects = [
      { storage_bucket: stored.storageBucket, storage_key: stored.storageKey },
      ...uploadOutcome.replacedSignatureRows,
    ];
    for (const prior of cleanupObjects) {
      await deleteCheckInStoredPhotoIfUnreferenced(
        this.prisma,
        this.mediaStorage,
        tenantId,
        prior.storage_bucket,
        prior.storage_key,
      );
    }

    return {
      created: uploadOutcome.created,
      item: await this.toMediaDto(uploadOutcome.row),
    };
  }

  /** Removes one photo of an unsigned check-in (row, damage marker references, stored object). */
  async remove(
    orderId: string,
    mediaId: string,
    expectedRevision: number,
  ): Promise<WorkshopCheckInMediaDeleteResponseDto> {
    const { tenantId, siteId } = await resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
    const checkIn = await this.findCheckInForOrder(tenantId, siteId, orderId);
    if (!checkIn) {
      throw new NotFoundException('Workshop check-in not found');
    }

    const removed = await this.prisma.$transaction((tx) =>
      deleteCheckInPhotoInTransaction(tx, {
        tenantId,
        orderId,
        checkInId: checkIn.id,
        mediaId,
        expectedRevision,
      }),
    );
    await deleteCheckInStoredPhotoIfUnreferenced(
      this.prisma,
      this.mediaStorage,
      tenantId,
      removed.storage_bucket,
      removed.storage_key,
    );
    return { revision: removed.revision };
  }

  private writeToStorage(params: {
    isSignature: boolean;
    tenantId: string;
    orderId: string;
    checkInId: string;
    bytes: Buffer;
    mimeType: string;
    filename: string;
  }): Promise<{ storageBucket: string; storageKey: string }> {
    const { isSignature, tenantId, orderId, checkInId, bytes, filename } =
      params;
    const objectId = randomUUID();
    if (isSignature) {
      return this.mediaStorage.uploadCheckInSignature({
        tenantId,
        orderId,
        checkInId,
        bytes,
        filename,
        objectId,
      });
    }
    return this.mediaStorage.uploadCheckInPhoto({
      tenantId,
      orderId,
      checkInId,
      bytes,
      mimeType: params.mimeType,
      filename,
      objectId,
    });
  }

  private async findCheckInForOrder(
    tenantId: string,
    siteId: string,
    orderId: string,
  ) {
    const order = await this.prisma.workshopOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      select: { id: true },
    });
    if (!order) {
      return null;
    }
    return this.prisma.workshopCheckIn.findFirst({
      where: { tenant_id: tenantId, workshop_order_id: orderId },
      select: { id: true },
    });
  }

  private async toMediaDto(row: {
    id: string;
    purpose: WorkshopMediaPurpose;
    mime_type: string;
    size_bytes: number;
    storage_bucket: string;
    storage_key: string;
  }): Promise<WorkshopCheckInMediaItemDto> {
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
