import type { Prisma } from '@prisma/client';
import type { SupplierEInvoiceFinding } from './supplier-e-invoice-rules.js';
import { XML_MEDIA_TYPE } from './supplier-e-invoice-archive.js';
import type { SupplierEInvoiceReceiptDto } from './supplier-e-invoice.dto.js';

export const RECEIPT_INCLUDE = {
  uploaded_by_user: {
    select: { id: true, firstName: true, lastName: true, email: true },
  },
  validations: { orderBy: [{ checked_at: 'asc' }, { id: 'asc' }] },
} satisfies Prisma.SupplierEInvoiceReceiptInclude;

export type ReceiptWithEvidence = Prisma.SupplierEInvoiceReceiptGetPayload<{
  include: typeof RECEIPT_INCLUDE;
}>;

/** The answer of the API. Bucket, key and generation never leave the server. */
export function toReceiptView(
  receipt: ReceiptWithEvidence,
): SupplierEInvoiceReceiptDto {
  return {
    id: receipt.id,
    legalEntityId: receipt.legal_entity_id,
    status: receipt.status,
    source: receipt.source,
    filename: receipt.filename,
    mediaType: receipt.media_type,
    sizeBytes: receipt.size_bytes,
    sha256: receipt.sha256,
    uploadedAt: receipt.createdAt.toISOString(),
    uploadedBy: uploader(receipt.uploaded_by_user),
    hasXml: receipt.media_type === XML_MEDIA_TYPE || !!receipt.xml_sha256,
    syntax: receipt.syntax,
    profileCode: receipt.profile_code,
    profileVersion: receipt.profile_version,
    facts: facts(receipt),
    // Written only by the check service, in this shape.
    findings: receipt.findings as unknown as SupplierEInvoiceFinding[],
    validations: receipt.validations.map(validation),
  };
}

function uploader(user: ReceiptWithEvidence['uploaded_by_user']) {
  const name = [user.firstName, user.lastName].filter(Boolean).join(' ');
  return { id: user.id, name: name || user.email };
}

const facts = (receipt: ReceiptWithEvidence) => ({
  invoiceNumber: receipt.invoice_number,
  issueDate: receipt.issue_date?.toISOString().slice(0, 10) ?? null,
  typeCode: receipt.type_code,
  currency: receipt.currency,
  guidelineId: receipt.guideline_id,
  sellerName: receipt.seller_name,
  sellerVatId: receipt.seller_vat_id,
  sellerTaxNumber: receipt.seller_tax_number,
  buyerName: receipt.buyer_name,
  buyerVatId: receipt.buyer_vat_id,
  grandTotal: receipt.grand_total?.toFixed(2) ?? null,
});

const validation = (row: ReceiptWithEvidence['validations'][number]) => ({
  id: row.id,
  outcome: row.outcome,
  profileCode: row.profile_code,
  profileVersion: row.profile_version,
  toolVersion: row.tool_version,
  bundleVersion: row.bundle_version,
  bundleSha256: row.bundle_sha256,
  contentSha256: row.content_sha256,
  reportSha256: row.report_sha256,
  ruleIds: row.rule_ids,
  checkedAt: row.checked_at.toISOString(),
});
