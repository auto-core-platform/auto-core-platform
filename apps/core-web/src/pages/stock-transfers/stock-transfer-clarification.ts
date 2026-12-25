import type { StockTransfer } from '@/api/stock-transfers'
import { missingQty } from './stock-transfer-progress'

export type ClarificationOutcome = 'found' | 'writeOff'
export type ClarificationLine = { id: string; qty: number }
export type ClarificationBlocker = 'qtyRange' | 'qtyMissing' | 'noteMissing'

type Lines = StockTransfer['lines']

function typedQty(line: Lines[number], qtyByLine: Record<string, string>) {
  return Number(qtyByLine[line.id] ?? missingQty(line))
}

/** Lines with a quantity above zero; an untouched line takes everything that is missing. */
export function buildClarificationLines(lines: Lines, qtyByLine: Record<string, string>): ClarificationLine[] {
  return lines.map((line) => ({ id: line.id, qty: typedQty(line, qtyByLine) })).filter((line) => line.qty > 0)
}

/** Why the dialog cannot be confirmed yet, or null. */
export function clarificationBlocker(
  outcome: ClarificationOutcome,
  lines: Lines,
  qtyByLine: Record<string, string>,
  note: string,
): ClarificationBlocker | null {
  const outOfRange = lines.some((line) => {
    const qty = typedQty(line, qtyByLine)
    return !(qty >= 0 && qty <= missingQty(line))
  })
  if (outOfRange) return 'qtyRange'
  if (buildClarificationLines(lines, qtyByLine).length === 0) return 'qtyMissing'
  return outcome === 'writeOff' && note.trim() === '' ? 'noteMissing' : null
}
