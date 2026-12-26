import { readAmount } from '@/lib/amount-input'

/** What is missing in a cash book dialog; the key of the reason line under its button. */
export type CashBlocker =
  | 'amount'
  | 'tillShort'
  | 'safeShort'
  | 'target'
  | 'text'
  | 'voucher'
  | 'note'
  | 'customer'
  | 'document'
  | 'creditNote'
  | 'reason'
  | 'confirmPaid'
  | 'confirmAml'

/** A typed amount as the API takes it; null when empty, unreadable, not above zero or with more than two decimals. */
export function apiAmount(text: string, allowZero = false): string | null {
  const value = readAmount(text)
  if (typeof value !== 'number' || value < 0 || (value === 0 && !allowZero)) return null
  const fixed = value.toFixed(2)
  return Number(fixed) === value ? fixed : null
}

export type OldDocumentValues = { number: string; date: string; amount: string }

export function completeDocument(row: OldDocumentValues, today: string): boolean {
  return Boolean(row.number.trim() && row.date && row.date <= today && apiAmount(row.amount))
}

/** Sum of the typed old invoices; unfinished rows count with what they already say. */
export function documentTotal(rows: OldDocumentValues[]): number {
  return rows.reduce((total, row) => total + Math.round(Number(apiAmount(row.amount) ?? 0) * 100), 0) / 100
}

export const VAT_RATES: Record<string, string[]> = { DE: ['19', '7', '0'], AT: ['20', '13', '10', '0'] }
