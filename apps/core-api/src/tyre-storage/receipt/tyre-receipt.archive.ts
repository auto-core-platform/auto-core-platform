import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { PdfStorage } from '../../common/pdf/pdf-storage.js';
import { getErrorCode } from '../../invoices/invoice-pdf-archive.helpers.js';

/**
 * The key carries the signature state, so an object written for an unsigned
 * render can never be adopted by a later render that embeds a signature.
 */
export function tyreReceiptPdfKey(
  tenantId: string,
  eventId: string,
  signatureStorageKey: string | null,
): string {
  const state = signatureStorageKey
    ? createHash('sha256')
        .update(signatureStorageKey)
        .digest('hex')
        .slice(0, 16)
    : 'unsigned';
  return `tyre-receipts/${tenantId}/${eventId}/receipt-${state}.pdf`;
}

export function tyreReceiptSignatureKey(
  tenantId: string,
  eventId: string,
  sha256: string,
): string {
  return `tyre-receipts/${tenantId}/${eventId}/signature-${sha256}.png`;
}

function identity(
  tenantId: string,
  eventId: string,
  kind: 'TYRE_RECEIPT' | 'TYRE_RECEIPT_SIGNATURE',
): Record<string, string> {
  return {
    tenant_id: tenantId,
    tyre_set_event_id: eventId,
    document_kind: kind,
  };
}

function matches(
  actual: Record<string, string> | undefined,
  expected: Record<string, string>,
): boolean {
  return Object.entries(expected).every(([k, v]) => actual?.[k] === v);
}

type ArchiveStorage = Pick<
  PdfStorage,
  'publishImmutableObject' | 'readImmutableObjectByKey'
>;

/**
 * Create-only upload keyed on the event. A losing parallel writer (412) adopts
 * the winner's object, so exactly one archive exists per event.
 */
export async function publishTyreReceiptObject(params: {
  storage: ArchiveStorage;
  bucket: string;
  tenantId: string;
  eventId: string;
  key: string;
  kind: 'TYRE_RECEIPT' | 'TYRE_RECEIPT_SIGNATURE';
  body: Buffer;
  contentType: string;
}): Promise<{ key: string; sha256: string }> {
  const meta = identity(params.tenantId, params.eventId, params.kind);
  try {
    const archive = await params.storage.publishImmutableObject({
      key: params.key,
      body: params.body,
      contentType: params.contentType,
      customMetadata: meta,
    });
    return { key: params.key, sha256: archive.sha256 };
  } catch (error) {
    if (getErrorCode(error) !== 412) throw error;
    const existing = await params.storage.readImmutableObjectByKey({
      bucket: params.bucket,
      key: params.key,
      validateMetadata: (m) => matches(m, meta),
    });
    return { key: params.key, sha256: existing.sha256 };
  }
}

export async function readTyreReceiptSignatureObject(params: {
  storage: ArchiveStorage;
  bucket: string;
  tenantId: string;
  eventId: string;
  key: string;
}): Promise<Buffer> {
  const meta = identity(
    params.tenantId,
    params.eventId,
    'TYRE_RECEIPT_SIGNATURE',
  );
  const object = await params.storage.readImmutableObjectByKey({
    bucket: params.bucket,
    key: params.key,
    validateMetadata: (m) => matches(m, meta),
  });
  return object.body;
}

/** Freeze the receipt exactly once; false when another request already won. */
export async function publishTyreReceiptIfUnset(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    eventId: string;
    bucket: string;
    key: string;
    sha256: string;
    generatedAt: Date;
    legalVersion: string;
    /** Signature the render embedded; any signature change meanwhile blocks the freeze. */
    signature: {
      storageKey: string | null;
      signedByName: string | null;
      signedAt: Date | null;
    };
  },
): Promise<boolean> {
  const { count } = await tx.tyreSetEvent.updateMany({
    where: {
      tenant_id: input.tenantId,
      id: input.eventId,
      event_type: 'CHECK_IN',
      receipt_pdf_sha256: null,
      signature_storage_key: input.signature.storageKey,
      signed_by_name: input.signature.signedByName,
      signed_at: input.signature.signedAt,
    },
    data: {
      receipt_pdf_storage_bucket: input.bucket,
      receipt_pdf_storage_key: input.key,
      receipt_pdf_sha256: input.sha256,
      receipt_pdf_generated_at: input.generatedAt,
      receipt_legal_version: input.legalVersion,
    },
  });
  return count === 1;
}
