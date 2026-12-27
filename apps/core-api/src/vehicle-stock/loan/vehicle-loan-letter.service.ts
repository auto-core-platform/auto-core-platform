import {
  BadRequestException,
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
import { vehiclePurchaseScope } from '../vehicle-purchase-scope.js';
import { VEHICLE_LOAN_ERROR_CODES } from './vehicle-loan.service.js';

/** The bank's letter about the open financing, stored like supplier documents (AUT-4601). */
@Injectable()
export class VehicleLoanLetterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly storage: PdfStorage,
  ) {}

  private async find(purchaseId: string) {
    const { tenantId, siteIds } = await vehiclePurchaseScope(
      this.tenantContext,
      this.siteContext,
    );
    const purchase = await this.prisma.vehiclePurchase.findFirst({
      where: {
        id: purchaseId,
        tenant_id: tenantId,
        site_id: { in: siteIds },
      },
      select: { loan: true },
    });
    if (!purchase)
      throw new NotFoundException({
        code: 'VEHICLE_PURCHASE_NOT_FOUND',
        message: 'Vehicle purchase not found',
      });
    if (!purchase.loan) {
      throw new BadRequestException({
        code: VEHICLE_LOAN_ERROR_CODES.MISSING,
        message: 'Record the open financing first.',
      });
    }
    return { tenantId, loan: purchase.loan };
  }

  async upload(
    purchaseId: string,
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
    const { tenantId, loan } = await this.find(purchaseId);
    const sha256 = purchaseDocumentSha256(body);
    const key = `vehicle-purchase-loans/${tenantId}/${purchaseId}/letter-${sha256}.${type.extension}`;
    try {
      await this.storage.publishImmutableObject({
        key,
        body,
        contentType: type.contentType,
        customMetadata: {
          tenant_id: tenantId,
          vehicle_purchase_id: purchaseId,
          document_kind: 'VEHICLE_LOAN_LETTER',
        },
      });
    } catch (error) {
      // Same bytes uploaded before: the content-addressed object already exists.
      if (getErrorCode(error) !== 412) throw error;
    }
    await this.prisma.vehiclePurchaseLoan.updateMany({
      where: { id: loan.id, tenant_id: tenantId },
      data: {
        letter_bucket: resolvePdfStorageBucket(),
        letter_key: key,
        // multer reads the multipart filename as latin1
        letter_filename: sanitizePurchaseDocumentFilename(
          file?.originalname
            ? Buffer.from(file.originalname, 'latin1').toString('utf8')
            : undefined,
          type.extension,
        ),
        letter_content_type: type.contentType,
      },
    });
  }

  async download(
    purchaseId: string,
  ): Promise<{ stream: Readable; filename: string; contentType: string }> {
    const { loan } = await this.find(purchaseId);
    if (!loan.letter_key)
      throw new NotFoundException({
        code: 'VEHICLE_LOAN_LETTER_NOT_FOUND',
        message: 'No letter stored',
      });
    const object = await this.storage.getPdfStream({
      bucket: loan.letter_bucket ?? undefined,
      key: loan.letter_key,
    });
    return {
      stream: object.stream,
      filename: loan.letter_filename ?? 'letter',
      contentType: loan.letter_content_type ?? 'application/octet-stream',
    };
  }
}
