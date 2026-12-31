import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { VehicleDocumentCategory } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { DEALER_INVENTORY_ROLES } from '../site/site.constants.js';
import { resolveActorUserId } from '../workshop/workshop-estimate-scope.js';
import type { VehicleDocumentUpload } from './vehicle-document-file.js';
import type {
  VehicleDocumentDto,
  WorkshopOrderDocumentsDto,
} from './vehicle-document.dto.js';
import {
  VehicleDocumentService,
  type VehicleDocumentFileScope,
} from './vehicle-document.service.js';
import { VehicleDocumentStorage } from './vehicle-document.storage.js';
import { listWorkshopPhotos, readWorkshopPhoto } from './workshop-photos.js';

/**
 * AUT-3649: the files of a vehicle. The vehicle belongs to the tenant; files and photos of its orders follow the
 * sites the user may read.
 */
@Injectable()
export class VehicleFileService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(VehicleDocumentService)
    private readonly documents: VehicleDocumentService,
    @Inject(VehicleDocumentStorage)
    private readonly storage: VehicleDocumentStorage,
  ) {}

  async list(vehicleId: string): Promise<WorkshopOrderDocumentsDto> {
    const scope = await this.scope(vehicleId);
    const [documents, photos] = await Promise.all([
      this.documents.list(scope),
      listWorkshopPhotos(this.prisma, ordersOf(scope)),
    ]);
    return { documents, photos };
  }

  async upload(
    vehicleId: string,
    file: VehicleDocumentUpload,
    category: VehicleDocumentCategory | undefined,
  ): Promise<VehicleDocumentDto> {
    const scope = await this.scope(vehicleId);
    return this.documents.upload(
      scope,
      await this.actor(scope),
      file,
      category,
    );
  }

  async setCategory(
    vehicleId: string,
    documentId: string,
    category: VehicleDocumentCategory,
  ): Promise<void> {
    await this.documents.setCategory(
      await this.scope(vehicleId),
      documentId,
      category,
    );
  }

  async remove(vehicleId: string, documentId: string): Promise<void> {
    const scope = await this.scope(vehicleId);
    await this.documents.remove(scope, documentId, await this.actor(scope));
  }

  async restore(vehicleId: string, documentId: string): Promise<void> {
    await this.documents.restore(await this.scope(vehicleId), documentId);
  }

  async content(vehicleId: string, documentId: string) {
    return this.documents.content(await this.scope(vehicleId), documentId);
  }

  async photoContent(vehicleId: string, mediaId: string) {
    const scope = await this.scope(vehicleId);
    return readWorkshopPhoto(this.prisma, this.storage, {
      ...ordersOf(scope),
      id: mediaId,
    });
  }

  private async scope(vehicleId: string): Promise<VehicleDocumentFileScope> {
    const tenantId = await this.tenantContext.getTenantId();
    const vehicle = await this.prisma.vehicle.findFirst({
      where: { id: vehicleId, tenant_id: tenantId },
      select: { id: true, inventory_role: true, site_id: true },
    });
    if (!vehicle) throw new NotFoundException('Vehicle not found');
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    if (
      (DEALER_INVENTORY_ROLES as readonly string[]).includes(
        vehicle.inventory_role,
      ) &&
      vehicle.site_id !== null &&
      !siteIds.includes(vehicle.site_id)
    ) {
      throw new NotFoundException('Vehicle not found');
    }
    return { tenantId, vehicleId, siteIds };
  }

  private actor(scope: VehicleDocumentFileScope): Promise<string> {
    return resolveActorUserId({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      tenantId: scope.tenantId,
    });
  }
}

/** The media of this vehicle's orders at the sites the user may read. */
function ordersOf({ tenantId, vehicleId, siteIds }: VehicleDocumentFileScope) {
  return {
    tenant_id: tenantId,
    workshop_order: {
      is: { vehicle_id: vehicleId, site_id: { in: siteIds } },
    },
  };
}
