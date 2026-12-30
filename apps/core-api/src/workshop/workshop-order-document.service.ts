import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { VehicleDocumentCategory } from '@prisma/client';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertSiteReadAccess } from '../site/site.authorization.js';
import type { VehicleDocumentUpload } from '../vehicle-document/vehicle-document-file.js';
import type {
  VehicleDocumentDto,
  WorkshopOrderDocumentsDto,
} from '../vehicle-document/vehicle-document.dto.js';
import {
  VehicleDocumentService,
  type VehicleDocumentOrderScope,
} from '../vehicle-document/vehicle-document.service.js';
import { VehicleDocumentStorage } from '../vehicle-document/vehicle-document.storage.js';
import {
  listWorkshopPhotos,
  readWorkshopPhoto,
} from '../vehicle-document/workshop-photos.js';
import { resolveActorUserId } from './workshop-estimate-scope.js';

/** AUT-4038: the files of one workshop order, scoped to the active site. */
@Injectable()
export class WorkshopOrderDocumentService {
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

  async list(orderId: string): Promise<WorkshopOrderDocumentsDto> {
    const scope = await this.scope(orderId);
    const [documents, photos] = await Promise.all([
      this.documents.list(scope),
      listWorkshopPhotos(this.prisma, {
        tenant_id: scope.tenantId,
        workshop_order_id: scope.workshopOrderId,
      }),
    ]);
    return { documents, photos };
  }

  async upload(
    orderId: string,
    file: VehicleDocumentUpload,
    category: VehicleDocumentCategory | undefined,
  ): Promise<VehicleDocumentDto> {
    const scope = await this.scope(orderId);
    const actor = await this.actor(scope);
    return this.documents.upload(scope, actor, file, category);
  }

  async setCategory(
    orderId: string,
    documentId: string,
    category: VehicleDocumentCategory,
  ): Promise<void> {
    await this.documents.setCategory(
      await this.scope(orderId),
      documentId,
      category,
    );
  }

  async remove(orderId: string, documentId: string): Promise<void> {
    const scope = await this.scope(orderId);
    const actor = await this.actor(scope);
    await this.documents.remove(scope, documentId, actor);
  }

  async restore(orderId: string, documentId: string): Promise<void> {
    await this.documents.restore(await this.scope(orderId), documentId);
  }

  async content(orderId: string, documentId: string) {
    return this.documents.content(await this.scope(orderId), documentId);
  }

  async photoContent(orderId: string, mediaId: string) {
    const scope = await this.scope(orderId);
    return readWorkshopPhoto(this.prisma, this.storage, {
      id: mediaId,
      tenant_id: scope.tenantId,
      workshop_order_id: scope.workshopOrderId,
    });
  }

  private async scope(orderId: string): Promise<VehicleDocumentOrderScope> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    await assertSiteReadAccess(
      this.prisma,
      this.tenantContext,
      tenantId,
      siteId,
    );
    const order = await this.prisma.workshopOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      select: { id: true, vehicle_id: true },
    });
    if (!order) throw new NotFoundException('Workshop order not found');
    return { tenantId, vehicleId: order.vehicle_id, workshopOrderId: order.id };
  }

  private actor(scope: VehicleDocumentOrderScope): Promise<string> {
    return resolveActorUserId({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      tenantId: scope.tenantId,
    });
  }
}
