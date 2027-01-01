import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AuditLogAction, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { buildListingExportZip } from '../vehicle/listing-export/listing-export-zip.js';
import {
  prepareDocumentFile,
  type PreparedDocumentFile,
  type VehicleDocumentUpload,
} from '../vehicle-document/vehicle-document-file.js';
import { VehicleDocumentStorage } from '../vehicle-document/vehicle-document.storage.js';
import { readWorkshopPhoto } from '../vehicle-document/workshop-photos.js';
import type { WarrantyClaimDocumentDto } from './dto/warranty-claim-document.dto.js';
import {
  assertClaimAcceptsDocuments,
  assertClaimDocumentLimits,
  claimDocumentFileName,
  isClaimDocumentRemovable,
  zipEntryNames,
} from './warranty-claim-document.rules.js';
import {
  findWarrantyAuditActorId,
  removeStoredClaimFiles,
} from './warranty-claim.db.js';
import {
  WARRANTY_CLAIM_ERROR_CODES,
  assertWarrantyClaimAccess,
} from './warranty-claim.rules.js';
import { lockClaimRow } from './warranty-claim.service.js';

const WITH_UPLOADER = {
  uploaded_by: { select: { firstName: true, lastName: true, email: true } },
} satisfies Prisma.WarrantyClaimDocumentInclude;

type Row = Prisma.WarrantyClaimDocumentGetPayload<{
  include: typeof WITH_UPLOADER;
}>;

type Scope = {
  tenantId: string;
  orderId: string;
  claimId: string;
  vehicleId: string;
};

function uploaderName(person: Row['uploaded_by']): string | null {
  if (!person) return null;
  const name = [person.firstName, person.lastName].filter(Boolean).join(' ');
  return name || person.email;
}

/** What the audit trail keeps of a file: no name, it may hold a person's name. */
function auditState(row: Row) {
  return {
    documentId: row.id,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    sourceMediaId: row.source_media_id,
  };
}

/**
 * AUT-4232: the files of a warranty claim. Same access as the claim itself (role and active site); the claim owns
 * its copies, so neither an order photo nor the vehicle file has to be shared with them.
 */
@Injectable()
export class WarrantyClaimDocumentService {
  private readonly logger = new Logger(WarrantyClaimDocumentService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(VehicleDocumentStorage)
    private readonly storage: VehicleDocumentStorage,
  ) {}

  async list(
    orderId: string,
    claimId: string,
  ): Promise<{ data: WarrantyClaimDocumentDto[] }> {
    const scope = await this.scope(orderId, claimId);
    const claim = await this.loadClaim(this.prisma, scope);
    const rows = await this.rows(scope);
    return { data: rows.map((row) => toDto(row, claim)) };
  }

  async upload(
    orderId: string,
    claimId: string,
    file: VehicleDocumentUpload,
  ): Promise<WarrantyClaimDocumentDto> {
    const scope = await this.scope(orderId, claimId);
    assertClaimAcceptsDocuments(await this.loadClaim(this.prisma, scope));
    return this.add(scope, await prepareDocumentFile(file), null);
  }

  /** Copies a photo of the order into the claim. Picking a photo that is already there changes nothing. */
  async attachPhoto(
    orderId: string,
    claimId: string,
    mediaId: string,
  ): Promise<WarrantyClaimDocumentDto> {
    const scope = await this.scope(orderId, claimId);
    const claim = await this.loadClaim(this.prisma, scope);
    assertClaimAcceptsDocuments(claim);
    const existing = await this.prisma.warrantyClaimDocument.findFirst({
      where: {
        tenant_id: scope.tenantId,
        warranty_claim_id: claimId,
        source_media_id: mediaId,
      },
      include: WITH_UPLOADER,
    });
    if (existing) return toDto(existing, claim);
    const photo = await readWorkshopPhoto(this.prisma, this.storage, {
      tenant_id: scope.tenantId,
      workshop_order_id: orderId,
      id: mediaId,
    });
    const prepared = await prepareDocumentFile({
      originalname: `Foto-${mediaId.slice(0, 8)}.jpg`,
      buffer: photo.bytes,
    });
    return this.add(scope, prepared, mediaId);
  }

  async remove(
    orderId: string,
    claimId: string,
    documentId: string,
  ): Promise<void> {
    const scope = await this.scope(orderId, claimId);
    const { tenantId } = scope;
    const removed = await this.prisma.$transaction(async (tx) => {
      await lockClaimRow(tx, tenantId, orderId, claimId);
      const claim = await this.loadClaim(tx, scope);
      assertClaimAcceptsDocuments(claim);
      const row = await tx.warrantyClaimDocument.findFirst({
        where: {
          id: documentId,
          tenant_id: tenantId,
          warranty_claim_id: claimId,
        },
        include: WITH_UPLOADER,
      });
      if (!row) throw claimDocumentNotFound();
      if (!isClaimDocumentRemovable(claim, row.createdAt)) {
        throw new ConflictException({
          code: WARRANTY_CLAIM_ERROR_CODES.DOCUMENT_LOCKED,
          message: 'This file was submitted with the claim and stays.',
        });
      }
      await tx.warrantyClaimDocument.deleteMany({
        where: { id: documentId, tenant_id: tenantId },
      });
      await this.audit(tx, scope, await this.actor(tx, tenantId), {
        before: auditState(row),
      });
      return row;
    });
    await removeStoredClaimFiles(this.storage, [removed], this.logger);
  }

  async content(orderId: string, claimId: string, documentId: string) {
    const scope = await this.scope(orderId, claimId);
    await this.loadClaim(this.prisma, scope);
    const row = await this.prisma.warrantyClaimDocument.findFirst({
      where: {
        id: documentId,
        tenant_id: scope.tenantId,
        warranty_claim_id: claimId,
      },
    });
    if (!row) throw claimDocumentNotFound();
    return {
      bytes: await this.read(row),
      mimeType: row.mime_type,
      fileName: row.file_name,
    };
  }

  /** All files of the claim in one ZIP, for the manufacturer's portal. */
  async archive(orderId: string, claimId: string): Promise<Buffer> {
    const scope = await this.scope(orderId, claimId);
    await this.loadClaim(this.prisma, scope);
    const rows = await this.rows(scope);
    if (rows.length === 0) throw claimDocumentNotFound();
    const names = zipEntryNames(rows.map((row) => row.file_name));
    const entries = [];
    for (const [index, row] of rows.entries()) {
      entries.push({
        name: names[index],
        bytes: await this.read(row),
        modifiedAt: row.createdAt,
      });
    }
    return buildListingExportZip(entries);
  }

  /** The object is written first, then the row under the claim lock; without a row the object goes again. */
  private async add(
    scope: Scope,
    prepared: PreparedDocumentFile,
    sourceMediaId: string | null,
  ): Promise<WarrantyClaimDocumentDto> {
    const { tenantId, orderId, claimId, vehicleId } = scope;
    const id = randomUUID();
    const stored = await this.storage.store({
      tenantId,
      vehicleId,
      documentId: id,
      extension: prepared.extension,
      bytes: prepared.bytes,
      contentType: prepared.mimeType,
      // An order with a claim keeps its vehicle, so the file never has to move.
      folder: `warranty-claims/${claimId}`,
    });
    const object = { storage_bucket: stored.bucket, storage_key: stored.key };
    let written: { row: Row; claim: ClaimState; duplicate: boolean };
    try {
      written = await this.prisma.$transaction(async (tx) => {
        await lockClaimRow(tx, tenantId, orderId, claimId);
        const claim = await this.loadClaim(tx, scope);
        assertClaimAcceptsDocuments(claim);
        const existing = await tx.warrantyClaimDocument.findMany({
          where: { tenant_id: tenantId, warranty_claim_id: claimId },
          include: WITH_UPLOADER,
        });
        const same = sourceMediaId
          ? existing.find((row) => row.source_media_id === sourceMediaId)
          : undefined;
        if (same) return { row: same, claim, duplicate: true };
        assertClaimDocumentLimits(existing, prepared.bytes.length);
        const actorUserId = await this.actor(tx, tenantId);
        const row = await tx.warrantyClaimDocument.create({
          data: {
            id,
            tenant_id: tenantId,
            warranty_claim_id: claimId,
            source_media_id: sourceMediaId,
            file_name: claimDocumentFileName(
              prepared.fileName,
              prepared.extension,
            ),
            mime_type: prepared.mimeType,
            size_bytes: prepared.bytes.length,
            ...object,
            uploaded_by_user_id: actorUserId,
          },
          include: WITH_UPLOADER,
        });
        await this.audit(tx, scope, actorUserId, { after: auditState(row) });
        return { row, claim, duplicate: false };
      });
    } catch (error) {
      await removeStoredClaimFiles(this.storage, [object], this.logger);
      throw error;
    }
    if (written.duplicate) {
      await removeStoredClaimFiles(this.storage, [object], this.logger);
    }
    return toDto(written.row, written.claim);
  }

  private actor(tx: Prisma.TransactionClient, tenantId: string) {
    return findWarrantyAuditActorId(tx, this.tenantContext, tenantId);
  }

  private async audit(
    tx: Prisma.TransactionClient,
    { claimId }: Scope,
    actorUserId: string | undefined,
    change: { before?: object; after?: object },
  ): Promise<void> {
    await this.auditService.recordTenantMutation(
      {
        entityType: 'WarrantyClaim',
        entityId: claimId,
        action: AuditLogAction.UPDATE,
        actorUserId,
        source: 'API',
        ...(change.before ? { before: { document: change.before } } : {}),
        ...(change.after ? { after: { document: change.after } } : {}),
      },
      tx,
    );
  }

  private rows({ tenantId, claimId }: Scope): Promise<Row[]> {
    return this.prisma.warrantyClaimDocument.findMany({
      where: { tenant_id: tenantId, warranty_claim_id: claimId },
      include: WITH_UPLOADER,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  private read(row: {
    storage_bucket: string;
    storage_key: string;
  }): Promise<Buffer> {
    return this.storage.read({
      bucket: row.storage_bucket,
      key: row.storage_key,
    });
  }

  /** An advisor or admin with an active site; the order is resolved through that site. */
  private async scope(orderId: string, claimId: string): Promise<Scope> {
    assertWarrantyClaimAccess(this.tenantContext);
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const order = await this.prisma.workshopOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      select: { vehicle_id: true },
    });
    if (!order) {
      throw new NotFoundException(`Workshop order ${orderId} not found`);
    }
    return { tenantId, orderId, claimId, vehicleId: order.vehicle_id };
  }

  private async loadClaim(
    db: Pick<Prisma.TransactionClient, 'warrantyClaim'>,
    { tenantId, orderId, claimId }: Scope,
  ): Promise<ClaimState> {
    const claim = await db.warrantyClaim.findFirst({
      where: { id: claimId, tenant_id: tenantId, workshop_order_id: orderId },
      select: { status: true, submitted_at: true },
    });
    if (!claim) {
      throw new NotFoundException(`Warranty claim ${claimId} not found`);
    }
    return claim;
  }
}

type ClaimState = Parameters<typeof assertClaimAcceptsDocuments>[0];

function toDto(row: Row, claim: ClaimState): WarrantyClaimDocumentDto {
  return {
    id: row.id,
    fileName: row.file_name,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    uploadedAt: row.createdAt,
    uploadedBy: uploaderName(row.uploaded_by),
    sourceMediaId: row.source_media_id,
    removable: isClaimDocumentRemovable(claim, row.createdAt),
  };
}

function claimDocumentNotFound(): NotFoundException {
  return new NotFoundException({
    code: WARRANTY_CLAIM_ERROR_CODES.DOCUMENT_NOT_FOUND,
    message: 'File not found. Reload the page.',
  });
}
