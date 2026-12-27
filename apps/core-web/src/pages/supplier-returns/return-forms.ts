import type { SupplierReturnLine } from '@/api/supplier-returns'
import { readAmount } from '@/lib/amount-input'

/** A typed quantity: digits with an optional comma or point. Null when unreadable. */
export function readQuantity(text: string): number | null {
  const value = text.trim().replace(',', '.')
  return /^\d+(\.\d{1,3})?$/.test(value) ? Number(value) : null
}

export function quantityWithin(text: string, max: number, allowZero = false): number | null {
  const value = readQuantity(text)
  if (value === null || value > max) return null
  return value > 0 || allowZero ? value : null
}

/** Net credit expected for some units, from the line's price and deduction; null without a price. */
export function expectedFor(line: SupplierReturnLine, quantity: number): number | null {
  if (line.unitCost === null) return null
  return Math.round(line.unitCost * quantity * (100 - line.deductionPercent)) / 100
}

export type CreditDraft = Record<string, { amount: string; differenceReason: string }>

export function creditRow(line: SupplierReturnLine, draft: CreditDraft) {
  const entry = draft[line.id] ?? { amount: '', differenceReason: '' }
  const amount = readAmount(entry.amount)
  const expected = expectedFor(line, line.openShippedQuantity)
  const difference = typeof amount === 'number' && expected !== null ? Math.round((expected - amount) * 100) / 100 : 0
  return { ...entry, value: amount, expected, difference }
}

export type CreditProblem = 'note' | 'amount' | 'reason' | null

/** Only lines with an amount are linked; a difference needs its reason. */
export function creditProblem(noteId: string, lines: SupplierReturnLine[], draft: CreditDraft): CreditProblem {
  if (!noteId) return 'note'
  const rows = lines.map((line) => creditRow(line, draft)).filter((row) => row.amount.trim() !== '')
  if (rows.length === 0 || rows.some((row) => typeof row.value !== 'number' || row.value < 0)) return 'amount'
  return rows.some((row) => row.difference !== 0 && !row.differenceReason.trim()) ? 'reason' : null
}

export function creditBody(noteId: string, lines: SupplierReturnLine[], draft: CreditDraft) {
  return {
    creditNoteId: noteId,
    lines: lines.flatMap((line) => {
      const row = creditRow(line, draft)
      if (row.amount.trim() === '' || typeof row.value !== 'number') return []
      return [{ lineId: line.id, amount: row.value, differenceReason: row.differenceReason.trim() || undefined }]
    }),
  }
}
