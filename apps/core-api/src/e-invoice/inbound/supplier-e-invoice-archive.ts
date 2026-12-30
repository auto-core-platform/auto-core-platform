import { createHash } from 'node:crypto';
import type { SupplierEInvoiceReceipt } from '@prisma/client';
import { resolvePdfStorageBucket } from '../../common/pdf/pdf-bucket.js';
import type { PdfStorage } from '../../common/pdf/pdf-storage.js';
import { getErrorCode } from '../../invoices/invoice-pdf-archive.helpers.js';

export const PDF_MEDIA_TYPE = 'application/pdf';
export const XML_MEDIA_TYPE = 'application/xml';

export type SupplierMediaType = typeof PDF_MEDIA_TYPE | typeof XML_MEDIA_TYPE;

/** ORIGINAL is the uploaded file, EMBEDDED_XML the invoice found inside a PDF. */
type ArtifactKind = 'ORIGINAL' | 'EMBEDDED_XML';

type Owner = Pick<
  SupplierEInvoiceReceipt,
  'tenant_id' | 'legal_entity_id' | 'sha256'
>;

export type ArchivedSupplierFile = {
  bucket: string;
  key: string;
  generation: string;
  sha256: string;
  sizeBytes: number;
};

export const sha256Of = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');

/** `sha256` is always the digest of the uploaded file, also for the XML taken out of it. */
const identityOf = (owner: Owner, kind: ArtifactKind) => ({
  tenant_id: owner.tenant_id,
  legal_entity_id: owner.legal_entity_id,
  original_sha256: owner.sha256,
  artifact_kind: kind,
});

const hasIdentity =
  (owner: Owner, kind: ArtifactKind) => (metadata: Record<string, string>) =>
    Object.entries(identityOf(owner, kind)).every(
      ([name, value]) => metadata[name] === value,
    );

function fileName(kind: ArtifactKind, mediaType: SupplierMediaType): string {
  if (kind === 'EMBEDDED_XML') return 'embedded.xml';
  return mediaType === PDF_MEDIA_TYPE ? 'original.pdf' : 'original.xml';
}

/**
 * Publishes one file create-only and reads it back before anything is recorded. The key is made of
 * tenant, company and digest, so an object that is already there must be the same file.
 */
export async function archiveSupplierFile(
  storage: PdfStorage,
  owner: Owner,
  kind: ArtifactKind,
  mediaType: SupplierMediaType,
  body: Buffer,
): Promise<ArchivedSupplierFile> {
  const bucket = resolvePdfStorageBucket();
  const key = `supplier-e-invoices/${owner.tenant_id}/${owner.legal_entity_id}/${owner.sha256}/${fileName(kind, mediaType)}`;
  try {
    await storage.publishImmutableObject({
      key,
      body,
      contentType: mediaType,
      customMetadata: identityOf(owner, kind),
    });
  } catch (error) {
    if (getErrorCode(error) !== 412) throw error;
  }
  const stored = await storage.inspectImmutableObject({ bucket, key });
  const sha256 = sha256Of(body);
  if (
    stored?.sha256 !== sha256 ||
    !hasIdentity(owner, kind)(stored.customMetadata)
  ) {
    throw new Error('The archived supplier file could not be verified.');
  }
  return {
    bucket,
    key,
    generation: stored.generation,
    sha256,
    sizeBytes: body.length,
  };
}

export async function readSupplierOriginal(
  storage: PdfStorage,
  receipt: SupplierEInvoiceReceipt,
): Promise<Buffer> {
  const { body } = await storage.readImmutableObjectGeneration({
    bucket: receipt.storage_bucket,
    key: receipt.storage_key,
    generation: receipt.storage_generation,
    expectedSha256: receipt.sha256,
    validateMetadata: hasIdentity(receipt, 'ORIGINAL'),
  });
  return body;
}

/** The invoice XML: the upload itself or the file taken out of the PDF. Null when there is none. */
export async function readSupplierXml(
  storage: PdfStorage,
  receipt: SupplierEInvoiceReceipt,
): Promise<Buffer | null> {
  if (receipt.media_type === XML_MEDIA_TYPE) {
    return readSupplierOriginal(storage, receipt);
  }
  if (
    !receipt.xml_storage_bucket ||
    !receipt.xml_storage_key ||
    !receipt.xml_storage_generation ||
    !receipt.xml_sha256
  ) {
    return null;
  }
  const { body } = await storage.readImmutableObjectGeneration({
    bucket: receipt.xml_storage_bucket,
    key: receipt.xml_storage_key,
    generation: receipt.xml_storage_generation,
    expectedSha256: receipt.xml_sha256,
    validateMetadata: hasIdentity(receipt, 'EMBEDDED_XML'),
  });
  return body;
}
