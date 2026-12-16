import type { WorkshopEstimateListFilters, WorkshopEstimateStatus } from '@/api/workshop-estimates'

/** Statuses with a chip. SUPERSEDED has its own switch, because it is the history, not a state to work on. */
export const ESTIMATE_STATUS_CHIPS = ['SENT', 'APPROVED', 'DECLINED', 'EXPIRED', 'DRAFT'] as const satisfies readonly WorkshopEstimateStatus[]

export type EstimateStatusChip = (typeof ESTIMATE_STATUS_CHIPS)[number]

/** What the filter bar shows. It lives in the URL, so a reload or a shared link keeps the view. */
export type EstimateListView = {
  /** Chosen statuses, any of them matches (OR). Empty means all. */
  statuses: EstimateStatusChip[]
  showOlder: boolean
  customerId: string
  customerName: string
  sentFrom: string
  sentTo: string
  /** Approved estimates over the overrun threshold whose customer was not informed (AUT-1928). */
  deviating: boolean
}

const VIEW_PARAMS = ['status', 'older', 'customerId', 'customerName', 'sentFrom', 'sentTo', 'deviating'] as const

/** `status=SENT,APPROVED` in chip order; unknown and repeated values (and the old `ALL`) drop out. */
function parseStatuses(value: string | null): EstimateStatusChip[] {
  const wanted = new Set((value ?? '').split(','))
  return ESTIMATE_STATUS_CHIPS.filter((chip) => wanted.has(chip))
}

/** Toggles one chip in the selection and keeps the chip order, so the URL and the API filter stay stable. */
export function toggleEstimateStatus(statuses: EstimateStatusChip[], chip: EstimateStatusChip): EstimateStatusChip[] {
  return ESTIMATE_STATUS_CHIPS.filter((candidate) => (candidate === chip ? !statuses.includes(chip) : statuses.includes(candidate)))
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

/** A hand-edited URL must not send a malformed day to the API, or show a customer filter without a name. */
function isoDayParam(params: URLSearchParams, key: string): string {
  const value = params.get(key) ?? ''
  return ISO_DAY.test(value) ? value : ''
}

export function parseEstimateListView(params: URLSearchParams): EstimateListView {
  const customerName = params.get('customerName') ?? ''
  return {
    statuses: parseStatuses(params.get('status')),
    showOlder: params.get('older') === '1',
    customerId: customerName ? (params.get('customerId') ?? '') : '',
    customerName,
    sentFrom: isoDayParam(params, 'sentFrom'),
    sentTo: isoDayParam(params, 'sentTo'),
    deviating: params.get('deviating') === '1',
  }
}

/** Writes the view into a copy of the params; defaults stay out of the URL and other params are kept. */
export function writeEstimateListView(params: URLSearchParams, view: EstimateListView): URLSearchParams {
  const next = new URLSearchParams(params)
  for (const key of VIEW_PARAMS) {
    next.delete(key)
  }
  if (view.statuses.length > 0) next.set('status', view.statuses.join(','))
  if (view.showOlder) next.set('older', '1')
  if (view.customerId) {
    next.set('customerId', view.customerId)
    next.set('customerName', view.customerName)
  }
  if (view.sentFrom) next.set('sentFrom', view.sentFrom)
  if (view.sentTo) next.set('sentTo', view.sentTo)
  if (view.deviating) next.set('deviating', '1')
  return next
}

/** The API takes the sent range only as a pair, from not after to. */
export function isSentRangeComplete(view: Pick<EstimateListView, 'sentFrom' | 'sentTo'>): boolean {
  return Boolean(view.sentFrom && view.sentTo && view.sentFrom <= view.sentTo)
}

export function hasInvalidSentRange(view: Pick<EstimateListView, 'sentFrom' | 'sentTo'>): boolean {
  return Boolean(view.sentFrom || view.sentTo) && !isSentRangeComplete(view)
}

/**
 * Without a status the API hides SUPERSEDED, so the switch sets that status explicitly. The deviation filter implies
 * APPROVED on the server and combines with the chosen statuses (AND); several statuses are an OR.
 */
export function toEstimateApiFilters(view: EstimateListView): WorkshopEstimateListFilters {
  const filters: WorkshopEstimateListFilters = {}
  if (view.showOlder) {
    filters.status = 'SUPERSEDED'
  } else {
    if (view.statuses.length > 0) filters.status = view.statuses.join(',')
    if (view.deviating) filters.deviating = 'true'
  }
  if (view.customerId) filters.customerId = view.customerId
  if (isSentRangeComplete(view)) {
    filters.sentFrom = view.sentFrom
    filters.sentTo = view.sentTo
  }
  return filters
}
