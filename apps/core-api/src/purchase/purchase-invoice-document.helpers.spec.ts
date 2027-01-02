import { describe, expect, it } from 'vitest';
import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import {
  assertPurchaseDocument,
  detectPurchaseDocumentType,
  omitDocumentStorage,
  purchaseDocumentKey,
  PURCHASE_DOCUMENT_MAX_BYTES,
  sanitizePurchaseDocumentFilename,
  toDetailWithDocument,
} from './purchase-invoice-document.helpers.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0]);

describe('purchase invoice document helpers (AUT-1538)', () => {
  it('detects PDF, JPG and PNG from the bytes', () => {
    expect(detectPurchaseDocumentType(Buffer.from('%PDF-1.7 x'))).toEqual({
      contentType: 'application/pdf',
      extension: 'pdf',
    });
    expect(detectPurchaseDocumentType(JPG)?.contentType).toBe('image/jpeg');
    expect(detectPurchaseDocumentType(PNG)?.contentType).toBe('image/png');
  });

  it('rejects other content, whatever the file name says', () => {
    expect(detectPurchaseDocumentType(Buffer.from('<html></html>'))).toBeNull();
    expect(detectPurchaseDocumentType(Buffer.alloc(0))).toBeNull();
  });

  it('rejects empty and oversized files', () => {
    expect(() => assertPurchaseDocument(undefined)).toThrow(
      BadRequestException,
    );
    expect(() =>
      assertPurchaseDocument(Buffer.alloc(PURCHASE_DOCUMENT_MAX_BYTES + 1)),
    ).toThrow(PayloadTooLargeException);
  });

  it('keys the object by tenant, bill and content hash', () => {
    expect(purchaseDocumentKey('t1', 'i1', 'abc', 'pdf')).toBe(
      'purchase-invoices/t1/i1/document-abc.pdf',
    );
  });

  it('keeps only a safe base name', () => {
    expect(
      sanitizePurchaseDocumentFilename('..\\x/Rechnung "1".pdf', 'pdf'),
    ).toBe('Rechnung 1.pdf');
    expect(sanitizePurchaseDocumentFilename(undefined, 'png')).toBe(
      'document.png',
    );
  });

  it('hides storage columns and exposes a document summary', () => {
    const uploadedAt = new Date('2026-12-09T10:00:00Z');
    const base = {
      id: 'i1',
      document_storage_bucket: 'b',
      document_storage_key: 'k',
      document_sha256: 's',
      document_filename: 'a.pdf',
      document_content_type: 'application/pdf',
      document_size_bytes: 12,
      document_uploaded_at: uploadedAt,
    };
    expect(toDetailWithDocument(base)).toEqual({
      id: 'i1',
      document: {
        filename: 'a.pdf',
        contentType: 'application/pdf',
        sizeBytes: 12,
        uploadedAt,
      },
    });
    expect(
      toDetailWithDocument({ ...base, document_storage_key: null }).document,
    ).toBeNull();
  });

  it('omits bucket, key and hash from other bill responses', () => {
    expect(
      omitDocumentStorage({
        id: 'i1',
        document_storage_bucket: 'b',
        document_storage_key: 'k',
        document_sha256: 's',
        document_filename: 'a.pdf',
      }),
    ).toEqual({ id: 'i1', document_filename: 'a.pdf' });
  });
});
