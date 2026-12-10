import { addDays, format } from 'date-fns'

import type { VehicleStockRow } from '@/api/vehicle-stock'

const ISO_DAY = 'yyyy-MM-dd'
/** Suggested validity of a new reservation. */
export const DEFAULT_RESERVATION_DAYS = 3

/** The day part of an API date (`yyyy-MM-dd` or ISO timestamp). */
export function reservationDay(until: string | null | undefined): string | null {
  return until ? until.slice(0, 10) : null
}

export function defaultReservationUntil(now: Date): string {
  return format(addDays(now, DEFAULT_RESERVATION_DAYS), ISO_DAY)
}

/** A reservation holds through its last day; it is expired from the next day on. */
export function isReservationExpired(
  row: Pick<VehicleStockRow, 'stock_status' | 'reserved_until'>,
  now: Date,
): boolean {
  const until = reservationDay(row.reserved_until)
  return row.stock_status === 'RESERVED' && until !== null && until < format(now, ISO_DAY)
}

export function formatReservationDay(until: string | null | undefined): string {
  const day = reservationDay(until)
  if (!day) return ''
  const [year, month, date] = day.split('-')
  return `${date}.${month}.${year}`
}

export function reservedByName(by: VehicleStockRow['reserved_by']): string | null {
  if (!by) return null
  return [by.firstName, by.lastName].filter(Boolean).join(' ') || by.email
}

export function reservedCustomerName(customer: VehicleStockRow['reserved_for_customer']): string | null {
  if (!customer) return null
  return customer.company_name || `${customer.first_name} ${customer.last_name}`.trim()
}
