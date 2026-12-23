import { DEALER_INVENTORY_ROLES } from '../../site/site.constants.js';
import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { VehicleListingDesiredState } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { EffectiveCapabilitiesService } from '../../common/country-pack/effective-capabilities.guard.js';
import { resolveCurrentReceivedStockPurchaseId } from '../equipment/vehicle-equipment-stock-cycle.js';
import {
  assertListingChannelActiveReadiness,
  listListingOfferFieldReadinessIssues,
  listListingVehicleActivationReadinessIssues,
} from '../listing/vehicle-listing-readiness.js';
import type { VehicleListingChannelValidationDto } from './dto/vehicle-listing-export-validation.dto.js';
import { listingSerializers } from './listing-serializers.js';
import type { EquipmentListingSerializerProfile } from '../equipment/vehicle-equipment-portal-map.types.js';
import {
  VEHICLE_MEDIA_STORAGE,
  type VehicleMediaStorage,
} from '../../vehicle-stock/vehicle-media/vehicle-media.storage.js';
import type { VehicleMediaVariantMap } from '../../vehicle-stock/vehicle-media/vehicle-media.types.js';
import { buildListingSerializerInput } from './listing-export-snapshot.builder.js';
import { formatListingExportValidationMessage } from './listing-export-validation.util.js';
import { resolveListingSerializer } from './listing-serializer.registry.js';
import {
  findDownloadableChannel,
  toOfferReadinessListing,
} from './listing-export-channel.js';
import { commitListingChannelGeneratedExport } from './vehicle-listing-export-channel-commit.js';

const listingInclude = {
  photos: { include: { media: true }, orderBy: { sort_order: 'asc' } },
  channels: true,
} as const;

const supportedSerializerProfiles = new Set(
  listingSerializers.map((serializer) => serializer.profileCode),
);

const vehicleExportSelect = {
  id: true,
  make: true,
  model: true,
  year: true,
  mileage: true,
  fuel_type: true,
  power_kw: true,
  first_registration_date: true,
  co2_wltp_g_km: true,
  co2_nedc_g_km: true,
  color: true,
  emission_class: true,
  inventory_role: true,
  stock_status: true,
  tax_scheme: true,
} as const;

function resolvePortalImageStorageKey(media: {
  processed_storage_key: string;
  variant_storage_keys: unknown;
}): string {
  const variants = media.variant_storage_keys as VehicleMediaVariantMap;
  return variants?.portal_md?.storage_key ?? media.processed_storage_key;
}

@Injectable()
export class VehicleListingExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly capabilities: EffectiveCapabilitiesService,
    @Inject(VEHICLE_MEDIA_STORAGE)
    private readonly mediaStorage: VehicleMediaStorage,
  ) {}

  private assertListingExportRoleAllowed(): void {
    const role = this.tenantContext.getAuthenticatedUser()?.role;
    if (role === 'DEMO') {
      throw new ForbiddenException({
        code: 'LISTING_EXPORT_DEMO_DENIED',
        message: 'Demo accounts cannot download listing export packages.',
      });
    }
  }

  private assertListingExportValidateAllowed(): void {
    const role = this.tenantContext.getAuthenticatedUser()?.role;
    if (role === 'DEMO') {
      throw new ForbiddenException({
        code: 'LISTING_VALIDATE_DEMO_DENIED',
        message:
          'Demo accounts cannot run marketplace listing export validation.',
      });
    }
  }

  async validateListingExport(
    vehicleId: string,
  ): Promise<{ channels: VehicleListingChannelValidationDto[] }> {
    this.assertListingExportValidateAllowed();
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();

    const vehicle = await this.prisma.vehicle.findFirst({
      where: {
        id: vehicleId,
        tenant_id: tenantId,
        inventory_role: { in: [...DEALER_INVENTORY_ROLES] },
        location: { site_id: siteId },
      },
      select: vehicleExportSelect,
    });
    if (!vehicle) {
      throw new NotFoundException(`Vehicle ${vehicleId} not found`);
    }

    const stockPurchaseId = await resolveCurrentReceivedStockPurchaseId(
      this.prisma,
      tenantId,
      vehicleId,
      siteId,
    );

    const listing = await this.prisma.vehicleListing.findFirst({
      where: {
        tenant_id: tenantId,
        vehicle_id: vehicleId,
        stock_purchase_id: stockPurchaseId,
        site_id: siteId,
      },
      include: listingInclude,
    });
    if (!listing) {
      throw new NotFoundException({
        code: 'VEHICLE_LISTING_NOT_FOUND',
        message: 'No marketplace listing exists for this stock cycle.',
      });
    }

    const [selections, freeTextItems] = await Promise.all([
      this.prisma.vehicleEquipmentSelection.findMany({
        where: {
          tenant_id: tenantId,
          stock_purchase_id: stockPurchaseId,
        },
        include: { option: true },
      }),
      this.prisma.vehicleEquipmentFreeTextItem.findMany({
        where: {
          tenant_id: tenantId,
          stock_purchase_id: stockPurchaseId,
        },
        orderBy: { sort_order: 'asc' },
      }),
    ]);

    const generatedAt = new Date();
    const equipmentSelections = selections.map((row) => ({
      code: row.option.code,
      label_de: row.option.label_de,
      label_en: row.option.label_en,
      assertion: row.assertion,
    }));
    const equipmentFreeTextLines = freeTextItems.map((row) => row.text);

    const readinessListing = toOfferReadinessListing(listing);
    const capabilities = await this.capabilities.resolve();

    const channels: VehicleListingChannelValidationDto[] = [];

    for (const channel of listing.channels) {
      const issues: VehicleListingChannelValidationDto['issues'] = [];

      issues.push(
        ...listListingOfferFieldReadinessIssues(readinessListing, capabilities),
      );
      issues.push(...listListingVehicleActivationReadinessIssues(vehicle));

      const profileCode =
        channel.serializer_profile as EquipmentListingSerializerProfile;
      const serializerSupported = supportedSerializerProfiles.has(profileCode);

      if (serializerSupported) {
        const serializer = resolveListingSerializer(profileCode);
        const validationSnapshot = buildListingSerializerInput({
          profileCode: serializer.profileCode,
          mappingVersion: channel.mapping_version,
          generatedAt,
          listing,
          vehicle,
          equipmentSelections,
          equipmentFreeTextLines,
          imageBytesByMediaId: new Map(),
          allowMissingImageBytes: true,
          allowIncompleteListing: true,
        });
        issues.push(...serializer.validate(validationSnapshot));
      }

      channels.push({
        platform: channel.platform,
        serializer_profile: channel.serializer_profile,
        serializer_supported: serializerSupported,
        issues,
      });
    }

    return { channels };
  }

  async downloadListingPackage(
    vehicleId: string,
    profileCode: string,
  ): Promise<{
    filename: string;
    bytes: Buffer;
    sha256: string;
    byteLength: number;
  }> {
    this.assertListingExportRoleAllowed();
    const serializer = resolveListingSerializer(profileCode);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();

    const vehicle = await this.prisma.vehicle.findFirst({
      where: {
        id: vehicleId,
        tenant_id: tenantId,
        inventory_role: { in: [...DEALER_INVENTORY_ROLES] },
        location: { site_id: siteId },
      },
      select: vehicleExportSelect,
    });
    if (!vehicle) {
      throw new NotFoundException(`Vehicle ${vehicleId} not found`);
    }

    const stockPurchaseId = await resolveCurrentReceivedStockPurchaseId(
      this.prisma,
      tenantId,
      vehicleId,
      siteId,
    );

    const listing = await this.prisma.vehicleListing.findFirst({
      where: {
        tenant_id: tenantId,
        vehicle_id: vehicleId,
        stock_purchase_id: stockPurchaseId,
        site_id: siteId,
      },
      include: listingInclude,
    });
    if (!listing) {
      throw new NotFoundException({
        code: 'VEHICLE_LISTING_NOT_FOUND',
        message: 'No marketplace listing exists for this stock cycle.',
      });
    }

    const channel = findDownloadableChannel(listing.channels, serializer);

    assertListingChannelActiveReadiness(
      VehicleListingDesiredState.ACTIVE,
      toOfferReadinessListing(listing),
      vehicle,
      await this.capabilities.resolve(),
    );

    const sortedPhotos = listing.photos
      .slice()
      .sort((a, b) => a.sort_order - b.sort_order);
    if (sortedPhotos.length > serializer.limits.maxImagesPerListing) {
      throw new UnprocessableEntityException({
        code: 'LISTING_EXPORT_VALIDATION_FAILED',
        message: formatListingExportValidationMessage([
          {
            field: 'images',
            message: `${serializer.profileCode} export allows at most ${serializer.limits.maxImagesPerListing} images.`,
          },
        ]),
      });
    }

    const [selections, freeTextItems] = await Promise.all([
      this.prisma.vehicleEquipmentSelection.findMany({
        where: {
          tenant_id: tenantId,
          stock_purchase_id: stockPurchaseId,
        },
        include: { option: true },
      }),
      this.prisma.vehicleEquipmentFreeTextItem.findMany({
        where: {
          tenant_id: tenantId,
          stock_purchase_id: stockPurchaseId,
        },
        orderBy: { sort_order: 'asc' },
      }),
    ]);

    const generatedAt = new Date();
    const equipmentSelections = selections.map((row) => ({
      code: row.option.code,
      label_de: row.option.label_de,
      label_en: row.option.label_en,
      assertion: row.assertion,
    }));
    const equipmentFreeTextLines = freeTextItems.map((row) => row.text);

    const validationSnapshot = buildListingSerializerInput({
      profileCode: serializer.profileCode,
      mappingVersion: channel.mapping_version,
      generatedAt,
      listing,
      vehicle,
      equipmentSelections,
      equipmentFreeTextLines,
      imageBytesByMediaId: new Map(),
      allowMissingImageBytes: true,
    });

    const issues = serializer.validate(validationSnapshot);
    if (issues.length > 0) {
      throw new UnprocessableEntityException({
        code: 'LISTING_EXPORT_VALIDATION_FAILED',
        message: formatListingExportValidationMessage(issues),
        issues,
      });
    }

    const imageBytesByMediaId = new Map<string, Buffer>();
    const bucket = this.mediaStorage.resolveBucket();
    let accumulatedImageBytes = 0;
    for (const photo of sortedPhotos) {
      const key = resolvePortalImageStorageKey(photo.media);
      const bytes = await this.mediaStorage.readObject({ bucket, key });
      accumulatedImageBytes += bytes.length;
      const projectedZipBytes =
        accumulatedImageBytes + serializer.limits.maxCsvBytes;
      if (projectedZipBytes > serializer.limits.maxZipBytes) {
        throw new PayloadTooLargeException({
          code: 'LISTING_EXPORT_TOO_LARGE',
          message: 'Listing export package exceeds the allowed size.',
        });
      }
      imageBytesByMediaId.set(photo.media_id, bytes);
    }

    const snapshot = buildListingSerializerInput({
      profileCode: serializer.profileCode,
      mappingVersion: channel.mapping_version,
      generatedAt,
      listing,
      vehicle,
      equipmentSelections,
      equipmentFreeTextLines,
      imageBytesByMediaId,
    });

    const result = serializer.serialize(snapshot);
    if (result.byteLength > serializer.limits.maxZipBytes) {
      throw new PayloadTooLargeException({
        code: 'LISTING_EXPORT_TOO_LARGE',
        message: 'Listing export package exceeds the allowed size.',
      });
    }

    await commitListingChannelGeneratedExport(this.prisma, {
      tenantId,
      channelId: channel.id,
      generatedAt,
      contentSha256: listing.content_sha256,
    });

    return {
      filename: serializer.buildZipFilename({
        listingRef: listing.listing_ref,
        generatedAt,
      }),
      bytes: result.zipBytes,
      sha256: result.sha256,
      byteLength: result.byteLength,
    };
  }
}
