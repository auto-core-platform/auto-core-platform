import type { components } from '@/api/generated/openapi'

export type PaymentMethod = components['schemas']['PaymentMethod']

export const PAYMENT_JOURNAL_METHODS: readonly PaymentMethod[] = ['CASH', 'CARD', 'BANK_TRANSFER', 'CREDIT_REFUND', 'CREDIT_OFFSET', 'TRADE_IN_OFFSET', 'PURCHASE_OFFSET']

/** Filter of list, totals and CSV. Every field mirrors one API query parameter; no period means today. */
export type PaymentJournalFilter = {
  from?: string
  to?: string
  /** Default is the day of recording. */
  dateBasis?: 'value'
  method?: PaymentMethod
  siteId?: string
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const FILTER_KEYS = ['from', 'to', 'dateBasis', 'method', 'siteId'] as const

/** Reads the filter from the URL; a hand-edited value the API would refuse is dropped. */
export function parsePaymentJournalFilter(params: URLSearchParams): PaymentJournalFilter {
  const from = params.get('from')
  const to = params.get('to')
  const method = params.get('method')
  const siteId = params.get('siteId')
  const valid = (day: string | null) => (day && DAY.test(day) ? day : undefined)
  const reversed = Boolean(valid(from) && valid(to) && from! > to!)
  return {
    from: reversed ? undefined : valid(from),
    to: reversed ? undefined : valid(to),
    dateBasis: params.get('dateBasis') === 'value' ? 'value' : undefined,
    method: PAYMENT_JOURNAL_METHODS.find((value) => value === method),
    siteId: siteId && UUID.test(siteId) ? siteId : undefined,
  }
}

export function paymentJournalFilterQuery(filter: PaymentJournalFilter): URLSearchParams {
  const search = new URLSearchParams()
  for (const key of FILTER_KEYS) {
    const value = filter[key]
    if (value) search.set(key, value)
  }
  return search
}

export function withPaymentJournalFilter(params: URLSearchParams, filter: PaymentJournalFilter): URLSearchParams {
  const next = new URLSearchParams(params)
  for (const key of FILTER_KEYS) next.delete(key)
  for (const [key, value] of paymentJournalFilterQuery(filter)) next.set(key, value)
  return next
}

export function hasPaymentJournalFilter(filter: PaymentJournalFilter): boolean {
  return FILTER_KEYS.some((key) => filter[key] !== undefined)
}

/**
 * New first or last day. The other end follows so the period never runs backwards (`shown` is the period on screen);
 * clearing either field goes back to today.
 */
export function withPeriodEnd(
  filter: PaymentJournalFilter,
  shown: { from: string; to: string } | undefined,
  end: 'from' | 'to',
  value: string,
): PaymentJournalFilter {
  if (!value) return { ...filter, from: undefined, to: undefined }
  const from = filter.from ?? shown?.from ?? value
  const to = filter.to ?? shown?.to ?? value
  if (end === 'from') return { ...filter, from: value, to: to < value ? value : to }
  return { ...filter, from: from > value ? value : from, to: value }
}
