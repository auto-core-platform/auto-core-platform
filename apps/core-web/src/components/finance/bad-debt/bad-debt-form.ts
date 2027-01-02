import type { BadDebtReason } from '@/api/useBadDebts'
import { validatePurchaseDocumentFile } from '@/features/purchase-bills/document-file'
import { parseTransferAmount, readAmountCents } from '../transfer-payment-form'

export const BAD_DEBT_REASONS: readonly BadDebtReason[] = ['INSOLVENCY', 'SETTLEMENT_OR_JUDGEMENT', 'OWN_WAIVER']

export type BadDebtValues = {
  reason: BadDebtReason | ''
  date: string
  amount: string
  fee: string
  file: File | null
}

export type BadDebtLimits = {
  today: string
  invoiceDate: string | undefined
  maxAmount: number | undefined
  /** Dunning fees sent and not yet written off. */
  feeMaximum: number | undefined
}

export type BadDebtBlocker =
  | 'reason'
  | 'date'
  | 'dateFuture'
  | 'dateBeforeInvoice'
  | 'amount'
  | 'amountTooHigh'
  | 'fee'
  | 'feeTooHigh'
  | 'file'
  | 'fileType'
  | 'fileSize'

function dateBlocker(date: string, { today, invoiceDate }: BadDebtLimits): BadDebtBlocker | null {
  if (!date) return 'date'
  if (date > today) return 'dateFuture'
  return invoiceDate && date < invoiceDate ? 'dateBeforeInvoice' : null
}

function amountBlocker(amount: string, { maxAmount }: BadDebtLimits): BadDebtBlocker | null {
  const cents = readAmountCents(amount)
  if (!cents) return 'amount'
  return maxAmount !== undefined && cents / 100 > maxAmount ? 'amountTooHigh' : null
}

function feeBlocker(fee: string, { feeMaximum }: BadDebtLimits): BadDebtBlocker | null {
  if (!fee.trim()) return null
  const cents = readAmountCents(fee)
  if (cents === null) return 'fee'
  return feeMaximum !== undefined && cents / 100 > feeMaximum ? 'feeTooHigh' : null
}

function fileBlocker(file: File | null): BadDebtBlocker | null {
  if (!file) return 'file'
  const problem = validatePurchaseDocumentFile(file)
  if (!problem) return null
  return problem === 'invalidType' ? 'fileType' : 'fileSize'
}

/** First field that blocks the write-off; null when it may be sent. */
export function badDebtBlocker(values: BadDebtValues, limits: BadDebtLimits): BadDebtBlocker | null {
  if (!values.reason) return 'reason'
  return (
    dateBlocker(values.date, limits) ??
    amountBlocker(values.amount, limits) ??
    feeBlocker(values.fee, limits) ??
    fileBlocker(values.file)
  )
}

/** The amount the server is asked about: readable, above zero and at most what can be written off. */
export function previewAmount(amount: string, maxAmount: number | undefined): string | undefined {
  const parsed = parseTransferAmount(amount)
  return parsed && maxAmount !== undefined && Number(parsed) <= maxAmount ? parsed : undefined
}
