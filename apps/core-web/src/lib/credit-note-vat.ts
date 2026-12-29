import type { CreditNoteResponseDto } from '@/api/useCreditNotes'
import { roundCents } from '@/lib/money'

export type CreditNoteVatLine = { rate: number; tax: number }

const toCents = (value: unknown) => Math.round(Number(value) * 100)

type Cents = { net: number; tax: number }

function snapshotCents(snapshot: unknown): (Cents & { rate: number }) | null {
  if (typeof snapshot !== 'object' || snapshot === null) return null
  const { tax_rate: rate, net, tax } = snapshot as Record<string, unknown>
  if ([rate, net, tax].some((value) => typeof value !== 'string')) return null
  const line = { rate: Number(rate), net: toCents(net), tax: toCents(tax) }
  return Object.values(line).every(Number.isFinite) ? line : null
}

/**
 * VAT of a credit note per rate, from the amounts the server stored on its lines. The server may round once per rate
 * instead of per line, so this is null unless both ways agree for every rate and add up to the VAT of the document:
 * the page then shows that one amount instead.
 */
export function creditNoteVatPerRate({ items, totalTax }: Pick<CreditNoteResponseDto, 'items' | 'totalTax'>): CreditNoteVatLine[] | null {
  const byRate = new Map<number, Cents>()
  for (const { snapshot } of items) {
    const line = snapshotCents(snapshot)
    if (!line) return null
    const { net, tax } = byRate.get(line.rate) ?? { net: 0, tax: 0 }
    byRate.set(line.rate, { net: net + line.net, tax: tax + line.tax })
  }
  const rates = [...byRate].sort(([a], [b]) => b - a)
  const isRoundedAlike = rates.every(([rate, { net, tax }]) => roundCents((net * rate) / 10_000) === tax)
  const sum = rates.reduce((total, [, { tax }]) => total + tax, 0)
  if (rates.length === 0 || !isRoundedAlike || sum !== toCents(totalTax)) return null
  return rates.map(([rate, { tax }]) => ({ rate, tax: tax / 100 }))
}
