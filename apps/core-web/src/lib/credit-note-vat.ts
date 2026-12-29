import type { CreditNoteResponseDto } from '@/api/useCreditNotes'

export type CreditNoteVatLine = { rate: number; tax: number }

const toCents = (value: unknown) => Math.round(Number(value) * 100)

function snapshotTax(snapshot: unknown): { rate: number; cents: number } | null {
  if (typeof snapshot !== 'object' || snapshot === null) return null
  const { tax_rate: rate, tax } = snapshot as Record<string, unknown>
  if (typeof rate !== 'string' || typeof tax !== 'string') return null
  const line = { rate: Number(rate), cents: toCents(tax) }
  return Number.isFinite(line.rate) && Number.isFinite(line.cents) ? line : null
}

/**
 * VAT of a credit note per rate, from the amounts the server stored on its lines. Null unless they add up to the VAT
 * of the document to the cent: the page then shows that one amount instead.
 */
export function creditNoteVatPerRate({ items, totalTax }: Pick<CreditNoteResponseDto, 'items' | 'totalTax'>): CreditNoteVatLine[] | null {
  const centsByRate = new Map<number, number>()
  for (const { snapshot } of items) {
    const line = snapshotTax(snapshot)
    if (!line) return null
    centsByRate.set(line.rate, (centsByRate.get(line.rate) ?? 0) + line.cents)
  }
  const sum = [...centsByRate.values()].reduce((total, cents) => total + cents, 0)
  if (centsByRate.size === 0 || sum !== toCents(totalTax)) return null
  return [...centsByRate].sort(([a], [b]) => b - a).map(([rate, cents]) => ({ rate, tax: cents / 100 }))
}
