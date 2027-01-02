import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { AuditLogAction, WorkshopOrderStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { AuditService } from '../audit/audit.service.js';
import { PdfStorage } from '../common/pdf/pdf-storage.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  assertPurchaseDocument,
  detectPurchaseDocumentType,
  sanitizePurchaseDocumentFilename,
} from '../purchase/purchase-invoice-document.helpers.js';
import type {
  RecordWorkshopPayerApprovalDto,
  WorkshopPayerApprovalResponseDto,
} from './dto/record-workshop-payer-approval.dto.js';
import {
  resolveActorUserId,
  assertCustomRoleMayHandleOrderDocuments,
  resolveEstimateScope,
  type EstimateScope,
} from './workshop-estimate-scope.js';

export const PAYER_APPROVAL_AUDIT_SOURCE = 'workshop-payer-approval';

export type PayerApprovalUpload =
  { originalname?: string; buffer?: Buffer } | undefined;

type StoredPdf = {
  payer_approval_document_bucket: string;
  payer_approval_document_key: string;
  payer_approval_document_name: string;
};

const CLOSED_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.INVOICED,
  WorkshopOrderStatus.CANCELLED,
];

/** AUT-4588: the approval of the payer (leasing or fleet company), recorded by hand on the order. */
@Injectable()
export class WorkshopPayerApprovalService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PdfStorage) private readonly storage: PdfStorage,
  ) {}

  async record(
    orderId: string,
    dto: RecordWorkshopPayerApprovalDto,
    file: PayerApprovalUpload,
  ): Promise<WorkshopPayerApprovalResponseDto> {
    const scope = await this.scope();
    const actorUserId = await resolveActorUserId({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      tenantId: scope.tenantId,
    });
    const where = {
      id: orderId,
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
    };
    await this.assertOpenOrder(where);
    const document = file?.buffer
      ? await this.storePdf(scope, orderId, file)
      : null;
    const data = {
      payer_approval_number: dto.number ?? null,
      payer_approval_limit_cents: dto.limit_amount
        ? Math.round(Number(dto.limit_amount) * 100)
        : null,
      payer_approval_date: new Date(`${dto.date}T00:00:00.000Z`),
      payer_approval_name: dto.name,
      payer_approval_recorded_at: new Date(),
    };
    await this.prisma.$transaction(async (tx) => {
      // A correction without a new file keeps the stored PDF.
      await tx.workshopOrder.updateMany({
        where,
        data: { ...data, ...document },
      });
      await this.audit.recordTenantMutation(
        {
          entityType: 'WorkshopOrder',
          entityId: orderId,
          action: AuditLogAction.UPDATE,
          actorUserId,
          source: PAYER_APPROVAL_AUDIT_SOURCE,
          after: {
            ...data,
            payer_approval_date: dto.date,
            document_name: document?.payer_approval_document_name ?? null,
          },
        },
        tx,
      );
    });
    return { orderId };
  }

  async document(
    orderId: string,
  ): Promise<{ stream: Readable; filename: string }> {
    const scope = await this.scope();
    // Reading the order opens the route; the insurer's document stays with those who handle estimates or orders.
    assertCustomRoleMayHandleOrderDocuments(this.tenantContext);
    const order = await this.prisma.workshopOrder.findFirst({
      where: { id: orderId, tenant_id: scope.tenantId, site_id: scope.siteId },
      select: {
        payer_approval_document_bucket: true,
        payer_approval_document_key: true,
        payer_approval_document_name: true,
      },
    });
    if (!order?.payer_approval_document_key) {
      throw new NotFoundException('No approval document on this order.');
    }
    const object = await this.storage.getPdfStream({
      bucket: order.payer_approval_document_bucket ?? undefined,
      key: order.payer_approval_document_key,
    });
    return {
      stream: object.stream,
      filename: order.payer_approval_document_name ?? 'approval.pdf',
    };
  }

  private scope(): Promise<EstimateScope> {
    return resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
  }

  private async assertOpenOrder(where: {
    id: string;
    tenant_id: string;
    site_id: string;
  }): Promise<void> {
    const order = await this.prisma.workshopOrder.findFirst({
      where,
      select: { status: true },
    });
    if (!order) throw new NotFoundException('Workshop order not found');
    if (CLOSED_STATUSES.includes(order.status)) {
      throw new ConflictException({
        code: 'WORKSHOP_PAYER_APPROVAL_ORDER_CLOSED',
        message: 'An invoiced or cancelled order takes no approval.',
      });
    }
  }

  private async storePdf(
    scope: EstimateScope,
    orderId: string,
    file: PayerApprovalUpload,
  ): Promise<StoredPdf> {
    const body = file?.buffer;
    assertPurchaseDocument(body);
    const type = detectPurchaseDocumentType(body);
    if (type?.extension !== 'pdf') {
      throw new UnsupportedMediaTypeException({
        code: 'WORKSHOP_PAYER_APPROVAL_PDF_ONLY',
        message: 'Only a PDF file is allowed.',
      });
    }
    const key = `payer-approvals/${scope.tenantId}/${orderId}/${randomUUID()}.pdf`;
    const stored = await this.storage.publishImmutableObject({
      key,
      body,
      contentType: type.contentType,
      customMetadata: {
        tenant_id: scope.tenantId,
        workshop_order_id: orderId,
        document_kind: 'PAYER_APPROVAL',
      },
    });
    return {
      payer_approval_document_bucket: stored.bucket,
      payer_approval_document_key: key,
      // multer reads the multipart filename as latin1
      payer_approval_document_name: sanitizePurchaseDocumentFilename(
        file?.originalname
          ? Buffer.from(file.originalname, 'latin1').toString('utf8')
          : undefined,
        type.extension,
      ),
    };
  }
}
