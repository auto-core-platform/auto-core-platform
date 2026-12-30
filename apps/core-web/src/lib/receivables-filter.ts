import type { components } from '@/api/generated/openapi'

export type ReceivableBucket = components['schemas']['ReceivableBucket']

export const RECEIVABLE_BUCKETS: readonly ReceivableBucket[] = [
  'NOT_DUE',
  'DAYS_1_30',
  'DAYS_31_60',
  'DAYS_61_90',
  'DAYS_91_PLUS',
]

export type ReceivableFlagKind = components['schemas']['ReceivableFlagKind']

export const RECEIVABLE_FLAG_KINDS: readonly ReceivableFlagKind[] = ['COMPLAINT', 'INSTALMENT_AGREEMENT']

export type ReceivablesTab = 'invoices' | 'customers'

/** Filter of both tabs, header figures and CSV. Every field mirrors one API query parameter. */
export type ReceivablesFilter = {
  bucket?: ReceivableBucket
  overdueOnly?: boolean
  /** Only invoices with customer credit (Guthaben). */
  creditOnly?: boolean
  minOutstanding?: string
  dueFrom?: string
  dueTo?: string
  customerType?: 'PRIVATE' | 'COMPANY'
  customerId?: string
  siteId?: string
  legalEntityId?: string
  /** Invoice number, customer name or outstanding amount. */
  search?: string
  /** Only while dunning is on: the dunning level (1-5) and whether dunning is blocked. */
  dunningLevel?: number
  dunningBlocked?: boolean
  /** Only items marked as disputed or as instalments. */
  flag?: ReceivableFlagKind
  /** Only customers whose resubmission day is today or earlier. */
  followUpDue?: boolean
}

export const DUNNING_FILTER_LEVELS = [1, 2, 3, 4, 5] as const

export const RECEIVABLES_SEARCH_MAX_LENGTH = 200

const DAY = /^\d{4}-\d{2}-\d{2}$/
const AMOUNT = /^\d{1,10}(\.\d{1,2})?$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const matching = (value: string | null, pattern: RegExp) => (value && pattern.test(value) ? value : undefined)

/** Reads the filter from the URL; a hand-edited value the API would refuse is dropped. */
export function parseReceivablesFilter(params: URLSearchParams): ReceivablesFilter {
  const bucket = params.get('bucket')
  const customerType = params.get('customerType')
  const dunningLevel = Number(params.get('dunningLevel'))
  return {
    dunningLevel: DUNNING_FILTER_LEVELS.find((level) => level === dunningLevel),
    dunningBlocked: params.get('dunningBlocked') === 'true' ? true : undefined,
    flag: RECEIVABLE_FLAG_KINDS.find((value) => value === params.get('flag')),
    bucket: RECEIVABLE_BUCKETS.find((value) => value === bucket),
    overdueOnly: params.get('overdueOnly') === 'true' ? true : undefined,
    creditOnly: params.get('creditOnly') === 'true' ? true : undefined,
    followUpDue: params.get('followUpDue') === 'true' ? true : undefined,
    minOutstanding: matching(params.get('minOutstanding'), AMOUNT),
    dueFrom: matching(params.get('dueFrom'), DAY),
    dueTo: matching(params.get('dueTo'), DAY),
    customerType: customerType === 'PRIVATE' || customerType === 'COMPANY' ? customerType : undefined,
    customerId: matching(params.get('customerId'), UUID),
    siteId: matching(params.get('siteId'), UUID),
    legalEntityId: matching(params.get('legalEntityId'), UUID),
    search: params.get('search')?.trim().slice(0, RECEIVABLES_SEARCH_MAX_LENGTH) || undefined,
  }
}

const FILTER_KEYS = ['bucket', 'overdueOnly', 'creditOnly', 'minOutstanding', 'dueFrom', 'dueTo', 'customerType', 'customerId', 'siteId', 'legalEntityId', 'search', 'dunningLevel', 'dunningBlocked', 'followUpDue', 'flag'] as const

/** Writes the filter into the URL, keeping every other parameter (tab, sort). */
export function withReceivablesFilter(params: URLSearchParams, filter: ReceivablesFilter): URLSearchParams {
  const next = new URLSearchParams(params)
  for (const key of FILTER_KEYS) next.delete(key)
  for (const key of FILTER_KEYS) {
    const value = filter[key]
    if (value !== undefined && value !== '' && value !== false) next.set(key, String(value))
  }
  return next
}

export function hasReceivablesFilter(filter: ReceivablesFilter): boolean {
  return FILTER_KEYS.some((key) => filter[key] !== undefined)
}

export function parseReceivablesTab(params: URLSearchParams): ReceivablesTab {
  return params.get('tab') === 'customers' ? 'customers' : 'invoices'
}

/** Query string of the API for the filter (no cursor, no sort). */
export function receivablesFilterQuery(filter: ReceivablesFilter): URLSearchParams {
  const search = new URLSearchParams()
  if (filter.bucket) search.set('bucket', filter.bucket)
  if (filter.overdueOnly) search.set('overdueOnly', 'true')
  if (filter.creditOnly) search.set('creditOnly', 'true')
  if (filter.minOutstanding) search.set('minOutstanding', filter.minOutstanding)
  if (filter.dueFrom) search.set('dueFrom', filter.dueFrom)
  if (filter.dueTo) search.set('dueTo', filter.dueTo)
  if (filter.customerType) search.set('customerType', filter.customerType)
  if (filter.customerId) search.set('customerId', filter.customerId)
  if (filter.siteId) search.set('siteId', filter.siteId)
  if (filter.legalEntityId) search.set('legalEntityId', filter.legalEntityId)
  if (filter.search) search.set('search', filter.search)
  if (filter.dunningLevel) search.set('dunningLevel', String(filter.dunningLevel))
  if (filter.dunningBlocked) search.set('dunningBlocked', 'true')
  if (filter.flag) search.set('flag', filter.flag)
  if (filter.followUpDue) search.set('followUpDue', 'true')
  return search
}
