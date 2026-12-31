import type {
  SupplierEInvoiceConfirmCode,
  SupplierEInvoiceDetail,
  SupplierEInvoiceUploadResult,
} from '@/api/supplier-e-invoices'

/** What can be done with a received e-invoice right now. */
export type ReviewStep = 'linked' | 'explain' | 'attach' | 'existing' | 'draft' | 'recheck'

/** These never become a bill; the finding says what to do instead. */
const EXPLAIN_ONLY = new Set<string>(['CREDIT_NOTE', 'FOREIGN_CURRENCY'])
/** Errors a person may confirm. */
const CONFIRMABLE = new Set<string>(['RECIPIENT_MISMATCH', 'REFERENCE_CONFLICT'])

type ReviewedReceipt = Pick<
  SupplierEInvoiceDetail,
  'purchaseInvoiceId' | 'findings' | 'existingBill' | 'status' | 'hasContent'
>

function isDraftable({ status, findings }: ReviewedReceipt): boolean {
  if (status !== 'VALID' && status !== 'NEEDS_REVIEW') return false
  return findings.every((finding) => finding.severity !== 'error' || CONFIRMABLE.has(finding.code))
}

export function reviewStep(receipt: ReviewedReceipt): ReviewStep {
  if (receipt.purchaseInvoiceId) return 'linked'
  if (receipt.findings.some((finding) => EXPLAIN_ONLY.has(finding.code))) return 'explain'
  // Received before AUT-4302: the file must be read again before a bill can take it.
  if (!receipt.hasContent) return 'recheck'
  if (receipt.existingBill) return receipt.existingBill.attachable ? 'attach' : 'existing'
  return isDraftable(receipt) ? 'draft' : 'recheck'
}

export function requiredConfirmations(receipt: SupplierEInvoiceDetail, step: ReviewStep): SupplierEInvoiceConfirmCode[] {
  if (step === 'attach') return receipt.attachConfirmations
  return step === 'draft' ? receipt.draftConfirmations : []
}

export type UploadOutcome = {
  kind: 'draft' | 'review' | 'existing' | 'none' | 'failed'
  billId?: string
  receiptId?: string
  errorCode?: string
}

export function uploadOutcome({ outcome, errorCode, receipt }: SupplierEInvoiceUploadResult): UploadOutcome {
  if (outcome === 'REJECTED' || !receipt) return { kind: 'failed', errorCode }
  if (receipt.status === 'NO_E_INVOICE') return { kind: 'none' }
  const billId = receipt.purchaseInvoiceId ?? undefined
  const kind = outcome === 'DUPLICATE' ? 'existing' : billId ? 'draft' : 'review'
  return { kind, billId, receiptId: receipt.id }
}
