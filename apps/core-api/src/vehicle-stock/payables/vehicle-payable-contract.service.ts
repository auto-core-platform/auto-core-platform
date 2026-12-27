import {
  Injectable,
  NotFoundException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Response } from 'express';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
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
import { assertContractPurchase } from '../ankaufvertrag/ankaufvertrag-facts.js';

/**
 * A signed contract is reached from the payable of a received car (AUT-4417) or from the purchase
 * itself, where it can be stored before the car is received (AUT-4509).
 */
export type SignedContractOwner = 'payable' | 'purchase';

export async function sendSignedContract(
  res: Response,
  file: { stream: Readable; filename: string; contentType: string },
): Promise<void> {
  res.set({
    'Content-Type': file.contentType,
    'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  });
  await pipeline(file.stream, res);
}

/** Signed purchase contract of a vehicle purchase (AUT-4417), stored like supplier documents. */
@Injectable()
export class VehiclePayableContractService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly storage: PdfStorage,
  ) {}

  private async find(id: string, owner: SignedContractOwner) {
    const { tenantId, siteIds } = await vehiclePurchaseScope(
      this.tenantContext,
      this.siteContext,
    );
    const purchase = await this.prisma.vehiclePurchase.findFirst({
      where: {
        id,
        tenant_id: tenantId,
        site_id: { in: siteIds },
        ...(owner === 'payable' ? { payable_due_date: { not: null } } : {}),
      },
      select: {
        acquisition_kind: true,
        status: true,
        contract_storage_bucket: true,
        contract_storage_key: true,
        contract_filename: true,
        contract_content_type: true,
      },
    });
    if (!purchase)
      throw new NotFoundException({
        code: 'VEHICLE_PAYABLE_OWNER_NOT_FOUND',
        message: `Vehicle ${owner} not found`,
      });
    return { tenantId, purchase };
  }

  async upload(
    id: string,
    file: { originalname?: string; buffer?: Buffer } | undefined,
    owner: SignedContractOwner = 'payable',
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
    const { tenantId, purchase } = await this.find(id, owner);
    if (owner === 'purchase') assertContractPurchase(purchase);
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

  async download(
    id: string,
    owner: SignedContractOwner = 'payable',
  ): Promise<{
    stream: Readable;
    filename: string;
    contentType: string;
  }> {
    const { purchase } = await this.find(id, owner);
    if (!purchase.contract_storage_key) {
      throw new NotFoundException({
        code: 'VEHICLE_PAYABLE_CONTRACT_MISSING',
        message: `Vehicle ${owner} has no signed contract`,
      });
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
