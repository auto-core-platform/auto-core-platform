import { createHash } from 'node:crypto';
import {
  BadRequestException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';

/** Original supplier document: 10 MB covers a scanned page at 300 dpi. */
export const PURCHASE_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;

export type PurchaseDocumentType = {
  contentType: 'application/pdf' | 'image/jpeg' | 'image/png';
  extension: 'pdf' | 'jpg' | 'png';
};

/** Detects the type from the file bytes; the client-supplied MIME type is never trusted. */
export function detectPurchaseDocumentType(
  body: Buffer,
): PurchaseDocumentType | null {
  if (body.subarray(0, 5).toString('latin1') === '%PDF-') {
    return { contentType: 'application/pdf', extension: 'pdf' };
  }
  if (
    body.length > 3 &&
    body[0] === 0xff &&
    body[1] === 0xd8 &&
    body[2] === 0xff
  ) {
    return { contentType: 'image/jpeg', extension: 'jpg' };
  }
  if (
    body.length > 8 &&
    body
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return { contentType: 'image/png', extension: 'png' };
  }
  return null;
}

export function assertPurchaseDocument(
  body: Buffer | undefined,
): asserts body is Buffer {
  if (!body || body.length === 0) {
    throw new BadRequestException({
      code: 'PURCHASE_DOCUMENT_REQUIRED',
      message: 'A document file is required',
    });
  }
  if (body.length > PURCHASE_DOCUMENT_MAX_BYTES) {
    throw new PayloadTooLargeException({
      code: 'PURCHASE_DOCUMENT_TOO_LARGE',
      message: 'Document is larger than 10 MB',
    });
  }
}

export function purchaseDocumentSha256(body: Buffer): string {
  return createHash('sha256').update(body).digest('hex');
}

/** Validates an upload and returns what storing it needs: bytes, detected type and hash. */
export function readPurchaseDocument(upload: Buffer | undefined) {
  assertPurchaseDocument(upload);
  const type = detectPurchaseDocumentType(upload);
  if (!type) {
    throw new UnsupportedMediaTypeException({
      code: 'PURCHASE_DOCUMENT_TYPE_UNSUPPORTED',
      message: 'Only PDF, JPG and PNG files are allowed',
    });
  }
  return { body: upload, type, sha256: purchaseDocumentSha256(upload) };
}

/** Tenant-scoped key; the hash makes the object content-addressed and create-only. */
export function purchaseDocumentKey(
  tenantId: string,
  invoiceId: string,
  sha256: string,
  extension: string,
): string {
  return `purchase-invoices/${tenantId}/${invoiceId}/document-${sha256}.${extension}`;
}

/** Display name: base name only, no path or control characters, bounded length. */
export function sanitizePurchaseDocumentFilename(
  name: string | undefined,
  extension: string,
): string {
  const base = Array.from(
    (name ?? '').replace(/\\/g, '/').split('/').pop() ?? '',
  )
    .filter((char) => char.charCodeAt(0) > 31 && char !== '"')
    .join('')
    .trim()
    .slice(0, 120);
  return base || `document.${extension}`;
}

type DocumentColumns = {
  document_storage_bucket: string | null;
  document_storage_key: string | null;
  document_sha256: string | null;
  document_filename: string | null;
  document_content_type: string | null;
  document_size_bytes: number | null;
  document_uploaded_at: Date | null;
};

/** Replaces the storage columns by a `document` summary; bucket, key and hash stay server-side. */
export function toDetailWithDocument<T extends DocumentColumns>(row: T) {
  const {
    document_storage_bucket: _bucket,
    document_storage_key: key,
    document_sha256: _sha,
    document_filename: filename,
    document_content_type: contentType,
    document_size_bytes: sizeBytes,
    document_uploaded_at: uploadedAt,
    ...rest
  } = row;
  void _bucket;
  void _sha;
  return {
    ...rest,
    document:
      key && filename && contentType && sizeBytes != null && uploadedAt
        ? { filename, contentType, sizeBytes, uploadedAt }
        : null,
  };
}

type StorageColumn =
  'document_storage_bucket' | 'document_storage_key' | 'document_sha256';

/** Drops the storage columns from any bill row (list, create, update), so they never leave the server. */
export function omitDocumentStorage<T extends object>(
  row: T,
): Omit<T, StorageColumn> {
  const copy = { ...row } as Record<string, unknown>;
  delete copy.document_storage_bucket;
  delete copy.document_storage_key;
  delete copy.document_sha256;
  return copy as Omit<T, StorageColumn>;
}
