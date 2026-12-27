import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PurchaseInvoiceStatus } from '@prisma/client';
import type { Readable } from 'node:stream';
import { PdfStorage } from '../common/pdf/pdf-storage.js';
import { resolvePdfStorageBucket } from '../common/pdf/pdf-bucket.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { getErrorCode } from '../invoices/invoice-pdf-archive.helpers.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  assemblePurchaseDocument,
  type PurchaseDocumentUpload,
} from './purchase-invoice-document-pages.js';
import {
  purchaseDocumentKey,
  purchaseDocumentSha256,
  sanitizePurchaseDocumentFilename,
} from './purchase-invoice-document.helpers.js';

export type PurchaseDocumentInfo = {
  filename: string;
  contentType: string;
  sizeBytes: number;
  uploadedAt: Date;
};

/** Original supplier document (AUT-1538): replaceable while DRAFT, frozen once posted. */
@Injectable()
export class PurchaseInvoiceDocumentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly storage: PdfStorage,
  ) {}

  async upload(
    id: string,
    files: PurchaseDocumentUpload[],
  ): Promise<PurchaseDocumentInfo> {
    const tenantId = await this.tenantContext.getTenantId();
    const invoice = await this.prisma.purchaseInvoice.findFirst({
      where: { id, tenant_id: tenantId },
      select: { status: true },
    });
    if (!invoice) throw new NotFoundException('Invoice not found');
    if (invoice.status !== PurchaseInvoiceStatus.DRAFT) throw draftRequired();

    const { body, type, originalname, converted } =
      await assemblePurchaseDocument(files);
    const sha256 = purchaseDocumentSha256(body);
    const key = purchaseDocumentKey(tenantId, id, sha256, type.extension);
    await this.publish(tenantId, id, key, body, type.contentType);

    const info: PurchaseDocumentInfo = {
      filename: storedFilename(originalname, type.extension, converted),
      contentType: type.contentType,
      sizeBytes: body.length,
      uploadedAt: new Date(),
    };
    // The status check is part of the write, so a bill posted meanwhile keeps its document.
    const updated = await this.prisma.purchaseInvoice.updateMany({
      where: { id, tenant_id: tenantId, status: PurchaseInvoiceStatus.DRAFT },
      data: {
        document_storage_bucket: resolvePdfStorageBucket(),
        document_storage_key: key,
        document_sha256: sha256,
        document_filename: info.filename,
        document_content_type: info.contentType,
        document_size_bytes: info.sizeBytes,
        document_uploaded_at: info.uploadedAt,
      },
    });
    if (updated.count === 0) throw draftRequired();
    return info;
  }

  private async publish(
    tenantId: string,
    invoiceId: string,
    key: string,
    body: Buffer,
    contentType: string,
  ): Promise<void> {
    try {
      await this.storage.publishImmutableObject({
        key,
        body,
        contentType,
        customMetadata: {
          tenant_id: tenantId,
          purchase_invoice_id: invoiceId,
          document_kind: 'PURCHASE_INVOICE_DOCUMENT',
        },
      });
    } catch (error) {
      // Same bytes uploaded before: the content-addressed object already exists.
      if (getErrorCode(error) !== 412) throw error;
    }
  }

  async download(id: string): Promise<{
    stream: Readable;
    filename: string;
    contentType: string;
    contentLength: number | null;
  }> {
    const tenantId = await this.tenantContext.getTenantId();
    const invoice = await this.prisma.purchaseInvoice.findFirst({
      where: { id, tenant_id: tenantId },
      select: {
        document_storage_bucket: true,
        document_storage_key: true,
        document_filename: true,
        document_content_type: true,
      },
    });
    if (!invoice) throw new NotFoundException('Invoice not found');
    if (!invoice.document_storage_key) {
      throw new NotFoundException('Invoice has no document');
    }
    const object = await this.storage.getPdfStream({
      bucket: invoice.document_storage_bucket ?? undefined,
      key: invoice.document_storage_key,
    });
    return {
      stream: object.stream,
      filename: invoice.document_filename ?? 'document',
      contentType:
        invoice.document_content_type ??
        object.contentType ??
        'application/octet-stream',
      contentLength: object.contentLength,
    };
  }
}

/** A converted file takes the extension of what is stored, e.g. IMG_1.heic -> IMG_1.jpg. */
function storedFilename(
  originalname: string | undefined,
  extension: string,
  converted: boolean,
): string {
  // multer reads the multipart filename as latin1
  const name = originalname
    ? Buffer.from(originalname, 'latin1').toString('utf8')
    : undefined;
  return sanitizePurchaseDocumentFilename(
    converted && name
      ? `${name.replace(/\.[^./\\]*$/, '')}.${extension}`
      : name,
    extension,
  );
}

function draftRequired(): ConflictException {
  return new ConflictException({
    code: 'PURCHASE_DOCUMENT_LOCKED',
    message: 'The document can only be changed while the bill is a draft',
  });
}
