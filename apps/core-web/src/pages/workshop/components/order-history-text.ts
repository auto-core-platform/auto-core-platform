import type { TFunction } from 'i18next'
import type { WorkshopOrderHistoryChange } from '@/api/workshop-order-history'
import { formatDateTime } from '@/lib/format'
import { formatStatusLabel } from '@/lib/i18n/enum-labels'

const TIME_FIELDS: ReadonlySet<WorkshopOrderHistoryChange['field']> = new Set([
  'appointmentStart',
  'appointmentEnd',
  'pickupTime',
  'handover',
])

function valueText(field: WorkshopOrderHistoryChange['field'], value: string): string {
  if (field === 'status') return formatStatusLabel(value)
  return TIME_FIELDS.has(field) ? formatDateTime(value) : value
}

/** One change in plain words, with the old value where there was one. */
export function historyChangeText(t: TFunction<'workshop'>, { field, before, after }: WorkshopOrderHistoryChange): string {
  if (field === 'status' && after === 'CANCELLED') return t('orderHistory.cancelled')
  const sentence = after === null
    ? t(`orderHistory.removed.${field}`)
    : t(`orderHistory.set.${field}`, { value: valueText(field, after) })
  // The handover says by itself what it replaced.
  if (before === null || field === 'handover') return sentence
  return `${sentence} ${t('orderHistory.previous', { value: valueText(field, before) })}`
}
