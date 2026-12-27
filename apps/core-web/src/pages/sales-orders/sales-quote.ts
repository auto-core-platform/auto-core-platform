import type { SalesOrder } from '@/api/types'
import { viennaToday } from '@/lib/remaining-days'

/** How long a new quote holds its prices unless the seller says otherwise. */
const DEFAULT_VALIDITY_DAYS = 14

type QuoteState = Pick<SalesOrder, 'status' | 'quote_valid_until'>

/** The quote's last valid day (`YYYY-MM-DD`), or an empty string. */
export function salesQuoteValidUntil(order: Pick<SalesOrder, 'quote_valid_until'>): string {
  return order.quote_valid_until?.slice(0, 10) ?? ''
}

export function isSalesQuoteExpired(order: QuoteState, today: string = viennaToday()): boolean {
  const validUntil = salesQuoteValidUntil(order)
  return order.status === 'QUOTE' && validUntil !== '' && validUntil < today
}

/** The badge status: an open quote past its validity reads as expired. */
export function salesOrderDisplayStatus(order: QuoteState): string {
  return isSalesQuoteExpired(order) ? 'QUOTE_EXPIRED' : order.status
}

export function defaultQuoteValidUntil(today: string = viennaToday()): string {
  const date = new Date(`${today}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + DEFAULT_VALIDITY_DAYS)
  return date.toISOString().slice(0, 10)
}

/** The validity a new order page starts with: set for `?quote=1` only. */
export function initialQuoteValidUntil(searchParams: URLSearchParams): string | undefined {
  return searchParams.get('quote') === '1' ? defaultQuoteValidUntil() : undefined
}
