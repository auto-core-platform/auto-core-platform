import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma, WorkshopCheckInAddendum } from '@prisma/client';
import { imageDecodeSlot } from '../common/media/image-decode-slot.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { MechanicMediaStorage } from '../mechanic/mechanic-media.storage.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreateWorkshopCheckInAddendumDto,
  WorkshopCheckInAddendumDto,
  WorkshopCheckInAddendumListDto,
} from './dto/workshop-check-in-addendum.dto.js';
import { requireCheckInRecorderName } from './workshop-check-in-absent.helpers.js';
import {
  CHECK_IN_ADDENDUM_ACKNOWLEDGEMENT_VERSION,
  resolveCheckInAddendumAcknowledgementText,
} from './workshop-check-in-acknowledgement.js';
import {
  addendumContentSha256,
  assertAddendumAllowed,
  assertSameAddendum,
  parseAddendumRequest,
  readAddendumPhotos,
  type CheckInAddendumPhoto,
} from './workshop-check-in-addendum.helpers.js';
import { lockWorkshopCheckInForUpdate } from './workshop-check-in-lock.helpers.js';
import {
  processCheckInMediaBytes,
  validateCheckInMediaUploadRequest,
} from './workshop-check-in-media-upload-request.js';
import { sha256Buffer } from './workshop-check-in-request-evidence.js';
import {
  CHECK_IN_ERROR_CODES,
  CHECK_IN_MAX_ADDENDA,
} from './workshop-check-in.rules.js';
import { resolveEstimateScope } from './workshop-estimate-scope.js';

export type CheckInAddendumFiles = {
  photos?: Express.Multer.File[];
  signature?: Express.Multer.File[];
};

type StoredObject = { storage_bucket: string; storage_key: string };

type Target = {
  tenantId: string;
  siteId: string;
  orderId: string;
  checkInId: string;
};

/**
 * AUT-3916: additions to a completed check-in. Append-only: there is no update or delete, and the
 * check-in row with its snapshot and digest is never written.
 */
@Injectable()
export class WorkshopCheckInAddendumService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly mediaStorage: MechanicMediaStorage,
    private readonly realtime: DashboardRealtimeService,
  ) {}

  async list(orderId: string): Promise<WorkshopCheckInAddendumListDto> {
    const { target, checkInStatus } = await this.findTarget(orderId);
    if (!checkInStatus) {
      throw new NotFoundException('Workshop check-in not found');
    }
    const rows = await this.prisma.workshopCheckInAddendum.findMany({
      where: { tenant_id: target.tenantId, check_in_id: target.checkInId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return { data: await Promise.all(rows.map((row) => this.toDto(row))) };
  }

  async create(
    orderId: string,
    dto: CreateWorkshopCheckInAddendumDto,
    files: CheckInAddendumFiles,
  ): Promise<{ created: boolean; body: WorkshopCheckInAddendumDto }> {
    const signatureFile = files.signature?.[0];
    const request = parseAddendumRequest(dto, Boolean(signatureFile));
    const { target, orderStatus, checkInStatus } =
      await this.findTarget(orderId);
    assertAddendumAllowed(orderStatus, checkInStatus);

    const contentSha256 = addendumContentSha256(
      dto,
      request,
      files.photos ?? [],
      signatureFile,
    );
    const existing = await this.findById(target.tenantId, dto.id);
    if (existing) {
      assertSameAddendum(existing, target.checkInId, contentSha256);
      return { created: false, body: await this.toDto(existing) };
    }

    const authUser = this.tenantContext.getAuthenticatedUser();
    const createdByName = await requireCheckInRecorderName(
      this.prisma,
      target.tenantId,
      authUser,
    );

    const stored: StoredObject[] = [];
    let row: WorkshopCheckInAddendum;
    try {
      const photos = await imageDecodeSlot.shareWait(() =>
        this.storePhotos(target, dto.id, files.photos ?? [], stored),
      );
      const signature = signatureFile
        ? await this.storeSignature(target, dto.id, signatureFile, stored)
        : null;
      row = await this.insert(target, {
        id: dto.id,
        tenant_id: target.tenantId,
        check_in_id: target.checkInId,
        text: request.text,
        content_sha256: contentSha256,
        zone_id: dto.zone_id ?? null,
        damage_type: dto.damage_type ?? null,
        photos_json: photos,
        created_by_user_id: authUser?.userId ?? null,
        created_by_name: createdByName,
        ...(signature
          ? {
              signed_by_name: request.signedByName,
              signature_bucket: signature.storage_bucket,
              signature_key: signature.storage_key,
              signature_sha256: signature.sha256,
              acknowledgement_version:
                CHECK_IN_ADDENDUM_ACKNOWLEDGEMENT_VERSION,
              acknowledgement_text: resolveCheckInAddendumAcknowledgementText(
                dto.acknowledgement_locale,
              ),
            }
          : {}),
      });
    } catch (error) {
      await Promise.all(
        stored.map((object) =>
          this.mediaStorage
            .deleteObjectIfExists(object.storage_bucket, object.storage_key)
            .catch(() => undefined),
        ),
      );
      throw error;
    }
    this.realtime.emitEntityUpdated(target.tenantId, {
      type: 'WORKSHOP_ORDER',
      action: 'UPDATED',
      entityId: orderId,
      siteId: target.siteId,
    });
    return { created: true, body: await this.toDto(row) };
  }

  /** Locks the check-in (no write to it) so the limit holds for parallel requests. */
  private insert(
    target: Target,
    data: Prisma.WorkshopCheckInAddendumUncheckedCreateInput,
  ): Promise<WorkshopCheckInAddendum> {
    return this.prisma.$transaction(async (tx) => {
      await lockWorkshopCheckInForUpdate(tx, target.tenantId, target.checkInId);
      const count = await tx.workshopCheckInAddendum.count({
        where: { tenant_id: target.tenantId, check_in_id: target.checkInId },
      });
      if (count >= CHECK_IN_MAX_ADDENDA) {
        throw new ConflictException({
          code: CHECK_IN_ERROR_CODES.CHECK_IN_ADDENDUM_LIMIT,
          message: 'No more addenda can be added to this check-in.',
        });
      }
      return tx.workshopCheckInAddendum.create({ data });
    });
  }

  private async storePhotos(
    target: Target,
    addendumId: string,
    files: Express.Multer.File[],
    stored: StoredObject[],
  ): Promise<CheckInAddendumPhoto[]> {
    const photos: CheckInAddendumPhoto[] = [];
    for (const file of files) {
      const { bytes, mimeType } = await processCheckInMediaBytes(
        validateCheckInMediaUploadRequest({
          file,
          clientUploadId: addendumId,
          purpose: 'CHECK_IN',
          expectedRevision: 0,
        }),
      );
      const object = await this.mediaStorage.uploadCheckInPhoto({
        ...target,
        bytes,
        mimeType,
        objectId: randomUUID(),
      });
      const photo = {
        storage_bucket: object.storageBucket,
        storage_key: object.storageKey,
        mime_type: mimeType,
        size_bytes: bytes.length,
      };
      stored.push(photo);
      photos.push(photo);
    }
    return photos;
  }

  private async storeSignature(
    target: Target,
    addendumId: string,
    file: Express.Multer.File,
    stored: StoredObject[],
  ): Promise<StoredObject & { sha256: string }> {
    const { bytes } = await processCheckInMediaBytes(
      validateCheckInMediaUploadRequest({
        file,
        clientUploadId: addendumId,
        purpose: 'CHECK_IN_SIGNATURE',
        expectedRevision: 0,
      }),
    );
    const object = await this.mediaStorage.uploadCheckInSignature({
      ...target,
      bytes,
      objectId: randomUUID(),
    });
    const signature = {
      storage_bucket: object.storageBucket,
      storage_key: object.storageKey,
      sha256: sha256Buffer(bytes),
    };
    stored.push(signature);
    return signature;
  }

  private findById(tenantId: string, id: string) {
    return this.prisma.workshopCheckInAddendum.findFirst({
      where: { tenant_id: tenantId, id },
    });
  }

  private async findTarget(orderId: string) {
    const { tenantId, siteId } = await resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
    const order = await this.prisma.workshopOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      select: {
        status: true,
        check_in: { select: { id: true, status: true } },
      },
    });
    return {
      target: {
        tenantId,
        siteId,
        orderId,
        checkInId: order?.check_in?.id ?? '',
      },
      orderStatus: order?.status,
      checkInStatus: order?.check_in?.status,
    };
  }

  private async toDto(
    row: WorkshopCheckInAddendum,
  ): Promise<WorkshopCheckInAddendumDto> {
    const urls = await Promise.all(
      readAddendumPhotos(row.photos_json).map((photo) =>
        this.mediaStorage
          .generateSignedReadUrl(
            photo.storage_bucket,
            photo.storage_key,
            photo.mime_type,
          )
          .catch(() => null),
      ),
    );
    return {
      id: row.id,
      text: row.text,
      zone_id: row.zone_id,
      damage_type: row.damage_type,
      created_at: row.createdAt.toISOString(),
      created_by_name: row.created_by_name,
      signed_by_name: row.signed_by_name,
      photo_urls: urls.filter((url): url is string => Boolean(url)),
    };
  }
}
