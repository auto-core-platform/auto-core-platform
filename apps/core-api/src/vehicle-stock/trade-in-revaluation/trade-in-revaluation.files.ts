import { UnsupportedMediaTypeException } from '@nestjs/common';
import { resolvePdfStorageBucket } from '../../common/pdf/pdf-bucket.js';
import type { PdfStorage } from '../../common/pdf/pdf-storage.js';
import { getErrorCode } from '../../invoices/invoice-pdf-archive.helpers.js';
import {
  assertPurchaseDocument,
  detectPurchaseDocumentType,
  purchaseDocumentSha256,
} from '../../purchase/purchase-invoice-document.helpers.js';
import { TRADE_IN_REVALUATION_ERRORS } from './trade-in-revaluation.helpers.js';

export type UploadedDocument = { buffer?: Buffer } | undefined;

export type StoredFile = {
  bucket: string;
  key: string;
  content_type: string;
};

/** Checks every upload before the first one is stored. */
export function checkUpload(file: UploadedDocument, allowPdf: boolean) {
  const body = file?.buffer;
  assertPurchaseDocument(body);
  const type = detectPurchaseDocumentType(body);
  if (!type || (!allowPdf && type.extension === 'pdf')) {
    throw new UnsupportedMediaTypeException({
      code: TRADE_IN_REVALUATION_ERRORS.FILE_UNSUPPORTED,
      message: allowPdf
        ? 'Only PDF, JPG and PNG files are allowed'
        : 'Only JPG and PNG photos are allowed',
    });
  }
  return { body, type };
}

export async function storeUpload(
  storage: PdfStorage,
  upload: ReturnType<typeof checkUpload>,
  scope: { tenantId: string; saleId: string },
): Promise<StoredFile> {
  const { body, type } = upload;
  const sha256 = purchaseDocumentSha256(body);
  const key = `vehicle-trade-in-revaluations/${scope.tenantId}/${scope.saleId}/${sha256}.${type.extension}`;
  try {
    await storage.publishImmutableObject({
      key,
      body,
      contentType: type.contentType,
      customMetadata: {
        tenant_id: scope.tenantId,
        vehicle_sale_id: scope.saleId,
        document_kind: 'VEHICLE_TRADE_IN_REVALUATION',
      },
    });
  } catch (error) {
    // Same bytes uploaded before: the content-addressed object already exists.
    if (getErrorCode(error) !== 412) throw error;
  }
  return {
    bucket: resolvePdfStorageBucket(),
    key,
    content_type: type.contentType,
  };
}
