import type { components } from '@/api/generated/openapi'
import type { SalesOrder } from '@/api/types'
import { getErrorCode, getErrorStatus } from '@/lib/error-utils'
import { formatQuantityLocalized } from '@/lib/format/display'

export type SalesDelivery = NonNullable<SalesOrder['delivery']>
export type DeliveryLine = SalesDelivery['lines'][number]
export type ReturnBody = components['schemas']['ReturnSalesDeliveryDto']

/** One sent return: its key, its values and the order that the dialog showed. */
export type ReturnRequest = { key: string; body: ReturnBody; order: SalesOrder }

/** What the dialog holds while it is open; the quantity is the typed text. */
export type ReturnForm = { lineId: string; quantity: string; locationId: string; reason: string }

export function openLinesOf(order: SalesOrder): DeliveryLine[] {
  return (order.delivery?.lines ?? []).filter((line) => Number(line.open_quantity) > 0)
}

/** The form never groups thousands: "1.000" would be read as 1. */
function quantityText(value: string | number, language: string): string {
  return formatQuantityLocalized(value, language, { maximumFractionDigits: 3, useGrouping: false })
}

/** A line starts with everything that is open; the bin is always chosen by the user. */
export function formOfLine(line: DeliveryLine | undefined, language: string, reason = ''): ReturnForm {
  return { lineId: line?.id ?? '', quantity: line ? quantityText(line.open_quantity, language) : '', locationId: '', reason }
}

/** The values of a request without a clear answer, as they were sent. */
export function formOfRequest(body: ReturnBody, language: string): ReturnForm {
  return {
    lineId: body.delivery_line_id,
    quantity: quantityText(body.quantity, language),
    locationId: body.location_id ?? '',
    reason: body.reason,
  }
}

/** The form for a reloaded order: the same line with its new open quantity, or the first line that is still open. */
export function formAfterReload(order: SalesOrder, form: ReturnForm, language: string): ReturnForm {
  const lines = openLinesOf(order)
  const same = lines.find((line) => line.id === form.lineId)
  if (same) return { ...form, quantity: quantityText(same.open_quantity, language) }
  return formOfLine(lines[0], language, form.reason)
}

/** Answered before the server looks for a stored return, so they say nothing about an earlier request. */
const BEFORE_STORED_CHECK = [401, 403, 429]

/**
 * Whether the return may be booked although the request failed. The server looks for the key before every business rule,
 * so any other refusal proves that nothing is booked under it. SALES_DELIVERY_RETURN_CONCURRENT proves nothing: it also
 * stands for a lost database connection, which can hide a commit.
 */
export function isUnclearAnswer(error: unknown, wasUnclear: boolean): boolean {
  const status = getErrorStatus(error)
  if (status === null || status === 408 || status >= 500) return true
  if (getErrorCode(error) === 'SALES_DELIVERY_RETURN_CONCURRENT') return true
  return wasUnclear && BEFORE_STORED_CHECK.includes(status)
}
