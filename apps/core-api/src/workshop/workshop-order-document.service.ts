import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  WorkshopMediaPurpose,
  type VehicleDocumentCategory,
} from '@prisma/client';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertSiteReadAccess } from '../site/site.authorization.js';
import type { VehicleDocumentUpload } from '../vehicle-document/vehicle-document-file.js';
import type {
  VehicleDocumentDto,
  WorkshopOrderDocumentsDto,
  WorkshopOrderPhotoDto,
} from '../vehicle-document/vehicle-document.dto.js';
import {
  VehicleDocumentService,
  type VehicleDocumentScope,
} from '../vehicle-document/vehicle-document.service.js';
import { VehicleDocumentStorage } from '../vehicle-document/vehicle-document.storage.js';
import { resolveActorUserId } from './workshop-estimate-scope.js';

/** Pictures of intake and tasks; the customer's signature is not one. */
const PHOTO_WHERE = {
  purpose: {
    in: [WorkshopMediaPurpose.GENERAL, WorkshopMediaPurpose.CHECK_IN],
  },
  mime_type: { startsWith: 'image/' },
};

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
      this.photos(scope),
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
    const media = await this.prisma.workshopMedia.findFirst({
      where: {
        ...PHOTO_WHERE,
        id: mediaId,
        tenant_id: scope.tenantId,
        workshop_order_id: scope.workshopOrderId,
      },
      select: { storage_bucket: true, storage_key: true, mime_type: true },
    });
    if (!media) {
      throw new NotFoundException({
        code: 'VEHICLE_DOCUMENT_NOT_FOUND',
        message: 'File not found. Reload the page.',
      });
    }
    const bytes = await this.storage.read({
      bucket: media.storage_bucket,
      key: media.storage_key,
    });
    return { bytes, mimeType: media.mime_type };
  }

  private async photos(
    scope: VehicleDocumentScope,
  ): Promise<WorkshopOrderPhotoDto[]> {
    const rows = await this.prisma.workshopMedia.findMany({
      where: {
        ...PHOTO_WHERE,
        tenant_id: scope.tenantId,
        workshop_order_id: scope.workshopOrderId,
      },
      select: {
        id: true,
        purpose: true,
        mime_type: true,
        createdAt: true,
        workshop_task: { select: { title: true } },
        uploaded_by_employee: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((row) => ({
      id: row.id,
      source:
        row.purpose === WorkshopMediaPurpose.CHECK_IN ? 'CHECK_IN' : 'TASK',
      taskTitle: row.workshop_task?.title ?? null,
      mimeType: row.mime_type,
      uploadedAt: row.createdAt,
      uploadedBy: row.uploaded_by_employee.name,
    }));
  }

  private async scope(orderId: string): Promise<VehicleDocumentScope> {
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

  private actor(scope: VehicleDocumentScope): Promise<string> {
    return resolveActorUserId({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      tenantId: scope.tenantId,
    });
  }
}
