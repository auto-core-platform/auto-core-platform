export type BonusLine = { rate: string; amount: string }

type Note = { total_amount: string }

const cents = (value: string) => Math.round(Number(value.trim().replace(',', '.')) * 100)

const filled = (lines: readonly BonusLine[]) => lines.filter((line) => line.amount.trim())

/** Gross of the picked credit notes and the typed lines, in Euro. */
export function bonusTotal(chosen: readonly Note[], lines: readonly BonusLine[]): number {
  const typed = filled(lines).reduce((sum, line) => sum + (cents(line.amount) || 0), 0)
  return (chosen.reduce((sum, note) => sum + cents(note.total_amount), 0) + typed) / 100
}

export type BonusBlocker = 'vendor' | 'document' | 'number' | 'rate' | 'sum'

/** Why the bonus cannot be saved yet; null when the document, the split and the sum are complete. */
export function bonusSubmitState(input: {
  vendorId: string
  chosen: readonly Note[]
  lines: readonly BonusLine[]
  number: string
  hasDocument: boolean
  amount: string
}): BonusBlocker | null {
  if (!input.vendorId) return 'vendor'
  const typed = filled(input.lines)
  if (typed.length > 0) {
    if (!input.hasDocument) return 'document'
    if (!input.number.trim()) return 'number'
    const rateOk = typed.every((line) => line.rate.trim() !== '' && Number.isFinite(cents(line.rate)) && cents(line.amount) > 0)
    if (!rateOk) return 'rate'
  }
  return Math.round(bonusTotal(input.chosen, input.lines) * 100) === cents(input.amount) ? null : 'sum'
}

/** One note per tax rate; the supplier's number must stay unique. */
export function bonusCreditNumber(number: string, rate: string, rateCount: number): string {
  return rateCount > 1 ? `${number.trim()} (${rate.trim()} %)` : number.trim()
}

export function toggleId(ids: readonly string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]
}
