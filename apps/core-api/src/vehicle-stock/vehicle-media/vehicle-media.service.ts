import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { PrismaService } from '../../prisma/prisma.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { requireActiveCurrentUser } from '../../site/site.authorization.js';
import { processUploadImage } from '../../common/media/image-processing.js';
import {
  assertVehiclePhotoMimeType,
  detectVehiclePhotoMimeType,
  requireVehiclePhotoUpload,
  VEHICLE_MEDIA_MAX_INPUT_PIXELS,
} from './vehicle-media-upload.rules.js';
import {
  convertHeicToJpeg,
  vehiclePhotoTooManyPixels,
  vehiclePhotoUnreadable,
} from './vehicle-media-heic.js';
import { syncVehicleListingContentHashWhenStockCycleExists } from '../../vehicle/listing/vehicle-listing-hash-sync.js';
import {
  DEFAULT_VEHICLE_MEDIA_MAIN_LIMITS,
  resolveVehicleMediaPortalVariants,
} from './vehicle-media-portal-variants.js';
import {
  VEHICLE_MEDIA_STORAGE,
  type VehicleMediaStorage,
} from './vehicle-media.storage.js';
import {
  collectVehicleMediaObjectKeys,
  type VehicleMediaVariantMap,
} from './vehicle-media.types.js';
import {
  findCurrentListingPhotos,
  followGalleryInListing,
  moveToFront,
  readGalleryIds,
  writeGalleryOrder,
} from './vehicle-media-order.js';
import {
  toVehicleMediaDto,
  type VehicleMediaDto,
} from './dto/vehicle-media.dto.js';

@Injectable()
export class VehicleMediaService {
  private readonly logger = new Logger(VehicleMediaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    @Inject(VEHICLE_MEDIA_STORAGE)
    private readonly storage: VehicleMediaStorage,
  ) {}

  async list(vehicleId: string): Promise<VehicleMediaDto[]> {
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertStockVehicleAtActiveSite(tenantId, vehicleId);
    const rows = await this.prisma.vehicleMedia.findMany({
      where: { tenant_id: tenantId, vehicle_id: vehicleId },
      orderBy: { sort_order: 'asc' },
    });
    return rows.map(toVehicleMediaDto);
  }

  async upload(
    vehicleId: string,
    file: Express.Multer.File | undefined,
  ): Promise<VehicleMediaDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    await this.assertStockVehicleAtActiveSite(tenantId, vehicleId);
    const uploaded = requireVehiclePhotoUpload(file);
    const detectedMime = detectVehiclePhotoMimeType(uploaded);
    const actor = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );

    const bytes = await this.readPhotoPixels(uploaded, detectedMime);
    const portalVariants = resolveVehicleMediaPortalVariants();
    const processed = await processUploadImage(bytes, {
      main: DEFAULT_VEHICLE_MEDIA_MAIN_LIMITS,
      variants: portalVariants,
      limitInputPixels: VEHICLE_MEDIA_MAX_INPUT_PIXELS,
    }).catch((error: unknown) => {
      if (error instanceof ServiceUnavailableException) throw error;
      throw vehiclePhotoUnreadable();
    });

    const mediaId = randomUUID();
    const bucket = this.storage.resolveBucket();
    const writtenKeys: string[] = [];

    try {
      const processedKey = await this.storage.storeProcessedObject({
        tenantId,
        vehicleId,
        mediaId,
        variantName: 'processed',
        bytes: processed.main.bytes,
        contentType: processed.main.contentType,
      });
      writtenKeys.push(processedKey);

      const variantMap: VehicleMediaVariantMap = {};
      for (const [name, variant] of Object.entries(processed.variants ?? {})) {
        const storageKey = await this.storage.storeProcessedObject({
          tenantId,
          vehicleId,
          mediaId,
          variantName: name,
          bytes: variant.bytes,
          contentType: variant.contentType,
        });
        writtenKeys.push(storageKey);
        variantMap[name] = {
          storage_key: storageKey,
          width: variant.width,
          height: variant.height,
          content_type: variant.contentType,
        };
      }

      const contentSha256 = createHash('sha256')
        .update(processed.main.bytes)
        .digest('hex');

      const created = await this.prisma.$transaction(async (tx) => {
        const maxOrder = await tx.vehicleMedia.aggregate({
          where: { tenant_id: tenantId, vehicle_id: vehicleId },
          _max: { sort_order: true },
        });
        const nextOrder = (maxOrder._max.sort_order ?? -1) + 1;
        const existingCount = await tx.vehicleMedia.count({
          where: { tenant_id: tenantId, vehicle_id: vehicleId },
        });
        const isFirst = existingCount === 0;

        return tx.vehicleMedia.create({
          data: {
            id: mediaId,
            tenant_id: tenantId,
            vehicle_id: vehicleId,
            site_id: siteId,
            sort_order: nextOrder,
            is_cover: isFirst,
            storage_bucket: bucket,
            processed_storage_key: processedKey,
            variant_storage_keys: variantMap,
            content_type: processed.main.contentType,
            width: processed.main.width,
            height: processed.main.height,
            content_sha256: contentSha256,
            created_by_user_id: actor.id,
          },
        });
      });

      return toVehicleMediaDto(created);
    } catch (error) {
      const cleanupError = await this.bestEffortDeleteWrittenObjects(
        bucket,
        writtenKeys,
      );
      if (cleanupError) {
        const primary =
          error instanceof Error ? error : new Error(String(error));
        throw new AggregateError(
          [primary, cleanupError],
          `${primary.message}; vehicle photo object cleanup also failed`,
          { cause: error },
        );
      }
      throw error;
    }
  }

  /** Returns bytes sharp can process: HEIC is converted to JPEG, everything else is checked as sent. */
  private async readPhotoPixels(
    uploaded: Buffer,
    mimeType: string,
  ): Promise<Buffer> {
    if (mimeType === 'image/heic') {
      return convertHeicToJpeg(uploaded);
    }
    assertVehiclePhotoMimeType(mimeType);
    const metadata = await sharp(uploaded, { limitInputPixels: false })
      .metadata()
      .catch(() => {
        throw vehiclePhotoUnreadable();
      });
    const pixelCount = (metadata.width ?? 0) * (metadata.height ?? 0);
    if (pixelCount > VEHICLE_MEDIA_MAX_INPUT_PIXELS) {
      throw vehiclePhotoTooManyPixels();
    }
    return uploaded;
  }

  async readContent(
    vehicleId: string,
    mediaId: string,
    variant: 'processed' | 'thumbnail',
  ): Promise<{ bytes: Buffer; contentType: string }> {
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertStockVehicleAtActiveSite(tenantId, vehicleId);
    const row = await this.prisma.vehicleMedia.findFirst({
      where: { tenant_id: tenantId, vehicle_id: vehicleId, id: mediaId },
    });
    if (!row) {
      throw new NotFoundException({
        code: 'VEHICLE_PHOTO_NOT_FOUND',
        message: 'Vehicle photo not found.',
      });
    }
    const variants = row.variant_storage_keys as VehicleMediaVariantMap;
    const key =
      (variant === 'thumbnail' && variants?.thumbnail?.storage_key) ||
      row.processed_storage_key;
    const bytes = await this.storage.readObject({
      bucket: row.storage_bucket,
      key,
    });
    return { bytes, contentType: row.content_type };
  }

  async reorder(
    vehicleId: string,
    mediaIds: string[],
  ): Promise<VehicleMediaDto[]> {
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertStockVehicleAtActiveSite(tenantId, vehicleId);

    if (!Array.isArray(mediaIds) || mediaIds.length === 0) {
      throw new BadRequestException({
        code: 'VEHICLE_PHOTO_ORDER_EMPTY',
        message: 'mediaIds must be a non-empty ordered list.',
      });
    }
    const unique = new Set(mediaIds);
    if (unique.size !== mediaIds.length) {
      throw new BadRequestException({
        code: 'VEHICLE_PHOTO_ORDER_DUPLICATE',
        message: 'mediaIds must not contain duplicates.',
      });
    }

    const existing = await this.prisma.vehicleMedia.findMany({
      where: { tenant_id: tenantId, vehicle_id: vehicleId },
      select: { id: true },
    });
    if (existing.length !== mediaIds.length) {
      throw new BadRequestException({
        code: 'VEHICLE_PHOTO_ORDER_INCOMPLETE',
        message:
          'mediaIds must list every photo for this vehicle exactly once.',
      });
    }
    const existingIds = new Set(existing.map((row) => row.id));
    for (const id of mediaIds) {
      if (!existingIds.has(id)) {
        throw new BadRequestException({
          code: 'VEHICLE_PHOTO_ORDER_FOREIGN',
          message:
            'mediaIds contains a photo that does not belong to this vehicle.',
        });
      }
    }

    await this.applyOrder(tenantId, vehicleId, mediaIds);

    return this.list(vehicleId);
  }

  /** The cover is the first photo, so setting it moves the photo to the front. */
  async setCover(vehicleId: string, mediaId: string): Promise<VehicleMediaDto> {
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertStockVehicleAtActiveSite(tenantId, vehicleId);

    const target = await this.prisma.vehicleMedia.findFirst({
      where: {
        tenant_id: tenantId,
        vehicle_id: vehicleId,
        id: mediaId,
      },
    });
    if (!target) {
      throw new NotFoundException({
        code: 'VEHICLE_PHOTO_NOT_FOUND',
        message: 'Vehicle photo not found.',
      });
    }

    const current = await readGalleryIds(this.prisma, { tenantId, vehicleId });
    await this.applyOrder(tenantId, vehicleId, moveToFront(current, mediaId));

    return toVehicleMediaDto({ ...target, sort_order: 0, is_cover: true });
  }

  private async applyOrder(
    tenantId: string,
    vehicleId: string,
    orderedIds: string[],
  ): Promise<void> {
    const siteId = await this.siteContext.getSiteId();
    await this.prisma.$transaction(async (tx) => {
      const scope = { tenantId, vehicleId, siteId };
      await writeGalleryOrder(tx, scope, orderedIds);
      await followGalleryInListing(tx, scope, orderedIds);
    });
  }

  async remove(vehicleId: string, mediaId: string): Promise<void> {
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertStockVehicleAtActiveSite(tenantId, vehicleId);

    const row = await this.prisma.vehicleMedia.findFirst({
      where: {
        tenant_id: tenantId,
        vehicle_id: vehicleId,
        id: mediaId,
      },
    });
    if (!row) {
      throw new NotFoundException({
        code: 'VEHICLE_PHOTO_NOT_FOUND',
        message: 'Vehicle photo not found.',
      });
    }

    const keys = collectVehicleMediaObjectKeys(row);
    await this.storage.deleteObjects(row.storage_bucket, keys);

    const siteId = await this.siteContext.getSiteId();
    await this.prisma.$transaction(async (tx) => {
      const current = await tx.vehicleMedia.findFirst({
        where: {
          tenant_id: tenantId,
          vehicle_id: vehicleId,
          id: mediaId,
        },
      });
      if (!current) {
        throw new NotFoundException({
          code: 'VEHICLE_PHOTO_NOT_FOUND',
          message: 'Vehicle photo not found.',
        });
      }
      const wasCover = current.is_cover;
      // Listings keep a restricting reference to their photos: drop it first, then re-hash.
      const unlisted = await tx.vehicleListingPhoto.deleteMany({
        where: { tenant_id: tenantId, media_id: mediaId },
      });
      await tx.vehicleMedia.delete({
        where: { tenant_id: tenantId, id: mediaId },
      });
      if (wasCover) {
        await this.promoteNextCover(tx, { tenantId, vehicleId, siteId });
      }
      if (unlisted.count > 0) {
        await syncVehicleListingContentHashWhenStockCycleExists(tx, {
          tenantId,
          siteId,
          vehicleId,
        });
      }
    });
  }

  /** The next listing photo leads, otherwise the next gallery photo. */
  private async promoteNextCover(
    tx: Prisma.TransactionClient,
    scope: { tenantId: string; vehicleId: string; siteId: string },
  ): Promise<void> {
    const remaining = await readGalleryIds(tx, scope);
    if (remaining.length === 0) return;
    const listing = await findCurrentListingPhotos(tx, scope);
    const next = listing?.photoIds[0] ?? remaining[0];
    await writeGalleryOrder(tx, scope, moveToFront(remaining, next));
  }

  async purgeStoredObjectsForVehicle(
    tenantId: string,
    vehicleId: string,
  ): Promise<void> {
    await this.storage.deleteVehicleMediaPrefix({ tenantId, vehicleId });
  }

  async purgeStoredObjectsForTenant(tenantId: string): Promise<void> {
    await this.storage.deleteTenantVehicleMediaPrefix(tenantId);
  }

  private async bestEffortDeleteWrittenObjects(
    bucket: string,
    keys: string[],
  ): Promise<Error | undefined> {
    if (keys.length === 0) {
      return undefined;
    }
    try {
      await this.storage.deleteObjects(bucket, keys);
      return undefined;
    } catch (error) {
      const cleanupError =
        error instanceof Error ? error : new Error(String(error));
      this.logger.warn(
        `Best-effort cleanup of failed vehicle photo upload objects failed: ${cleanupError.message}`,
      );
      return cleanupError;
    }
  }

  private async assertStockVehicleAtActiveSite(
    tenantId: string,
    vehicleId: string,
  ) {
    const siteId = await this.siteContext.getSiteId();
    const vehicle = await this.prisma.vehicle.findFirst({
      where: {
        id: vehicleId,
        tenant_id: tenantId,
        location: { site_id: siteId },
      },
      select: { id: true, site_id: true },
    });
    if (!vehicle) {
      throw new NotFoundException({
        code: 'VEHICLE_NOT_FOUND',
        message: `Vehicle ${vehicleId} not found`,
      });
    }
    return vehicle;
  }
}
