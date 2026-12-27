import { formatNumber } from '@/lib/format'
import type { VehicleStockRow } from '@/api/vehicle-stock'

const DAY_MS = 24 * 60 * 60 * 1000

/** Vehicles standing longer than this are flagged (warning, then critical). */
const STANDING_DAYS_WARNING = 90
const STANDING_DAYS_CRITICAL = 180

export type StandingTier = 'normal' | 'warning' | 'critical'

export function standingDays(receivedAt: string | null | undefined, now: number): number | null {
  if (!receivedAt) return null
  const received = Date.parse(receivedAt)
  if (Number.isNaN(received)) return null
  return Math.max(0, Math.floor((now - received) / DAY_MS))
}

export function standingTier(days: number | null): StandingTier {
  if (days != null && days > STANDING_DAYS_CRITICAL) return 'critical'
  if (days != null && days > STANDING_DAYS_WARNING) return 'warning'
  return 'normal'
}

export function reservedCustomerName(customer: VehicleStockRow['reserved_for_customer']): string | null {
  if (!customer) return null
  const person = [customer.first_name, customer.last_name].filter(Boolean).join(' ')
  return customer.company_name || person || null
}

/** Phone card line: "2020 · 80.000 km · Grau · W-123AB · …8995"; missing values are left out. */
export function vehicleCardIdentity(row: Pick<VehicleStockRow, 'year' | 'mileage' | 'color' | 'plate' | 'vin'>): string {
  return [
    row.year,
    row.mileage == null ? null : `${formatNumber(row.mileage)} km`,
    row.color,
    row.plate,
    row.vin ? `…${row.vin.slice(-4)}` : null,
  ].filter(Boolean).join(' · ')
}
