import type { CreditNoteResponseDto } from '@/api/useCreditNotes'
import { roundCents } from '@/lib/money'

export type CreditNoteVatLine = { rate: number; tax: number }

type Cents = { net: number; tax: number }

function snapshotCents(snapshot: unknown): (Cents & { rate: number }) | null {
  if (typeof snapshot !== 'object' || snapshot === null) return null
  const { tax_rate: rate, net, tax } = snapshot as Record<string, unknown>
  if ([rate, net, tax].some((value) => typeof value !== 'string')) return null
  const amounts = { rate: Number(rate), net: Number(net), tax: Number(tax) }
  if (!Object.values(amounts).every(Number.isFinite)) return null
  return { rate: amounts.rate, net: roundCents(amounts.net), tax: roundCents(amounts.tax) }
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
  if (rates.length === 0 || !isRoundedAlike || sum !== roundCents(Number(totalTax))) return null
  return rates.map(([rate, { tax }]) => ({ rate, tax: tax / 100 }))
}
