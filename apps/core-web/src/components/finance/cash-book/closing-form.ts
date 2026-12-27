import type { CashReport, CloseCashDayInput } from '@/api/cash-closing'
import { apiAmount } from './cash-book-form'

export type ClosingBlocker = 'open' | 'counted' | 'note' | 'terminal' | 'terminalNote'

export type ClosingValues = {
  counted: string | null
  note: string
  terminal: string
  terminalNote: string
}

const cents = (amount: string) => Math.round(Number(amount) * 100)

export function difference(amount: string, expected: string): number {
  return (cents(amount) - cents(expected)) / 100
}

/** Card money in the period asks for the terminal report; so does anything typed there. */
export function needsTerminal(report: CashReport): boolean {
  return cents(report.terminalExpected) !== 0
}

function terminalBlocker(report: CashReport, values: ClosingValues): ClosingBlocker | null {
  if (!values.terminal.trim()) return needsTerminal(report) ? 'terminal' : null
  const total = apiAmount(values.terminal, true)
  if (total === null) return 'terminal'
  return difference(total, report.terminalExpected) !== 0 && !values.terminalNote.trim() ? 'terminalNote' : null
}

export function closingBlocker(report: CashReport, values: ClosingValues): ClosingBlocker | null {
  if (report.openPayments.length > 0) return 'open'
  if (values.counted === null) return 'counted'
  if (difference(values.counted, report.expectedCash) !== 0 && !values.note.trim()) return 'note'
  return terminalBlocker(report, values)
}

export function closingBody(report: CashReport, values: ClosingValues, idempotencyKey: string): CloseCashDayInput {
  const terminal = values.terminal.trim() ? apiAmount(values.terminal, true) : null
  return {
    idempotencyKey,
    expected: report.expectedCash,
    counted: values.counted ?? '',
    ...(values.note.trim() ? { note: values.note.trim() } : {}),
    ...(terminal === null ? {} : { terminalTotal: terminal }),
    ...(values.terminalNote.trim() ? { terminalNote: values.terminalNote.trim() } : {}),
  }
}
