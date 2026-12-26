import type { LegacyDocumentSummary } from '@/api/legacy-documents'
import { formatNumber } from '@/lib/format/display'

/** Route of the new ACP document that a correction of a legacy document starts from. */
export function buildLegacyCorrectionPath(doc: Pick<LegacyDocumentSummary, 'doc_no' | 'customer_id'>): string {
  const params = new URLSearchParams({ legacyDocNo: doc.doc_no })
  if (doc.customer_id) params.set('customerId', doc.customer_id)
  return `/sales-orders/new?${params.toString()}`
}

export function isCreditMemo(doc: Pick<LegacyDocumentSummary, 'doc_type'>): boolean {
  return doc.doc_type === 'CREDIT_MEMO'
}

/** Credit memo totals are stated in the memo's own polarity; the sign is applied once, here. */
export function signedGross(doc: Pick<LegacyDocumentSummary, 'doc_type' | 'gross_total'>): number {
  const gross = Number(doc.gross_total)
  // `0 - gross`, not `-gross`: a zero total must not print as "-0,00 €".
  return isCreditMemo(doc) ? 0 - gross : gross
}

/** Locale formatted quantity with its unit, e.g. "1 h" or "2,5 h" (the API sends "1.000"). */
export function formatLegacyQuantity(quantity: string, unit: string): string {
  return `${formatNumber(quantity, { maximumFractionDigits: 3 })} ${unit}`.trim()
}
