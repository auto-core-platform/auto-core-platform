import type { LegacyDocumentSummary } from '@/api/legacy-documents'

/** Route of the new ACP document that a correction of a legacy document starts from. */
export function buildLegacyCorrectionPath(
  doc: Pick<LegacyDocumentSummary, 'doc_no' | 'customer_id'>,
): string {
  const params = new URLSearchParams({ legacyDocNo: doc.doc_no })
  if (doc.customer_id) params.set('customerId', doc.customer_id)
  return `/sales-orders/new?${params.toString()}`
}

export function isCreditMemo(doc: Pick<LegacyDocumentSummary, 'doc_type'>): boolean {
  return doc.doc_type === 'CREDIT_MEMO'
}

/** Credit memos carry positive magnitudes; the sign is applied once, here. */
export function signedGross(doc: Pick<LegacyDocumentSummary, 'doc_type' | 'gross_total'>): number {
  const gross = Number(doc.gross_total)
  return isCreditMemo(doc) ? -gross : gross
}
