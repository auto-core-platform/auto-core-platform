import { differenceInCalendarDays, parseISO } from 'date-fns'

import type { VehicleStockDetail } from '@/api/vehicle-stock'
import { reservationDay, reservedCustomerName } from './stock-reservation'

/** AUT-3596: the expired reservation that stands between this buyer and the sale; it never ends by itself. */
export type BlockingReservation = { name: string; days: number }

/**
 * Null unless the reservation's last day lies before `today` and neither the buyer nor the leasing driver
 * holds it. The API refuses the sale in the same cases (a car in preparation can be reserved too).
 */
export function blockingExpiredReservation(
  vehicle: VehicleStockDetail | undefined,
  buyerId: string | undefined,
  driverId: string | null | undefined,
  today: string,
): BlockingReservation | null {
  const holder = vehicle?.reserved_for_customer
  const until = reservationDay(vehicle?.reserved_until)
  if (!holder || !until || until >= today || !buyerId) return null
  if (vehicle?.stock_status !== 'RESERVED' && vehicle?.stock_status !== 'IN_PREP') return null
  if (holder.id === buyerId || holder.id === driverId) return null
  return {
    name: reservedCustomerName(holder) ?? '',
    days: differenceInCalendarDays(parseISO(today), parseISO(until)),
  }
}
