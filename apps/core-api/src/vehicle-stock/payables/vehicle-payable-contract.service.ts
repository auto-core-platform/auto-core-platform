import {
  Injectable,
  NotFoundException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Readable } from 'node:stream';
import { resolvePdfStorageBucket } from '../../common/pdf/pdf-bucket.js';
import { PdfStorage } from '../../common/pdf/pdf-storage.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { getErrorCode } from '../../invoices/invoice-pdf-archive.helpers.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  assertPurchaseDocument,
  detectPurchaseDocumentType,
  purchaseDocumentSha256,
  sanitizePurchaseDocumentFilename,
} from '../../purchase/purchase-invoice-document.helpers.js';
import { SiteContextService } from '../../site/site-context.service.js';

/** Signed purchase contract of a vehicle payable (AUT-4417), stored like supplier documents. */
@Injectable()
export class VehiclePayableContractService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly storage: PdfStorage,
  ) {}

  private async find(id: string) {
    const [tenantId, siteIds] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.listAuthorizedSiteIds(),
    ]);
    const purchase = await this.prisma.vehiclePurchase.findFirst({
      where: {
        id,
        tenant_id: tenantId,
        site_id: { in: siteIds },
        payable_due_date: { not: null },
      },
      select: {
        contract_storage_bucket: true,
        contract_storage_key: true,
        contract_filename: true,
        contract_content_type: true,
      },
    });
    if (!purchase) throw new NotFoundException('Vehicle payable not found');
    return { tenantId, purchase };
  }

  async upload(
    id: string,
    file: { originalname?: string; buffer?: Buffer } | undefined,
  ): Promise<void> {
    const body = file?.buffer;
    assertPurchaseDocument(body);
    const type = detectPurchaseDocumentType(body);
    if (!type) {
      throw new UnsupportedMediaTypeException({
        code: 'PURCHASE_DOCUMENT_TYPE_UNSUPPORTED',
        message: 'Only PDF, JPG and PNG files are allowed',
      });
    }
    const { tenantId } = await this.find(id);
    const sha256 = purchaseDocumentSha256(body);
    const key = `vehicle-purchase-contracts/${tenantId}/${id}/contract-${sha256}.${type.extension}`;
    try {
      await this.storage.publishImmutableObject({
        key,
        body,
        contentType: type.contentType,
        customMetadata: {
          tenant_id: tenantId,
          vehicle_purchase_id: id,
          document_kind: 'VEHICLE_PURCHASE_CONTRACT',
        },
      });
    } catch (error) {
      // Same bytes uploaded before: the content-addressed object already exists.
      if (getErrorCode(error) !== 412) throw error;
    }
    await this.prisma.vehiclePurchase.updateMany({
      where: { id, tenant_id: tenantId },
      data: {
        contract_storage_bucket: resolvePdfStorageBucket(),
        contract_storage_key: key,
        // multer reads the multipart filename as latin1
        contract_filename: sanitizePurchaseDocumentFilename(
          file?.originalname
            ? Buffer.from(file.originalname, 'latin1').toString('utf8')
            : undefined,
          type.extension,
        ),
        contract_content_type: type.contentType,
        contract_size_bytes: body.length,
        contract_uploaded_at: new Date(),
      },
    });
  }

  async download(id: string): Promise<{
    stream: Readable;
    filename: string;
    contentType: string;
  }> {
    const { purchase } = await this.find(id);
    if (!purchase.contract_storage_key) {
      throw new NotFoundException('Vehicle payable has no contract');
    }
    const object = await this.storage.getPdfStream({
      bucket: purchase.contract_storage_bucket ?? undefined,
      key: purchase.contract_storage_key,
    });
    return {
      stream: object.stream,
      filename: purchase.contract_filename ?? 'contract',
      contentType: purchase.contract_content_type ?? 'application/octet-stream',
    };
  }
}
