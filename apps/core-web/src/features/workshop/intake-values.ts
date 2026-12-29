import type { WorkshopOrder } from '@/api/types'
import { parseOdometer } from '@/features/tyre-storage/odometer-input'
import { eurosToCents } from '@/features/workshop/intake-commitments'
import { formatCurrency, formatOdometerKm } from '@/lib/format'

/** The values taken at intake that stay editable on the order until it is invoiced (AUT-3909). */
export type IntakeValueField = 'callbackPhone' | 'approvalLimitCents' | 'odometer' | 'fuelLevel' | 'keyTag'

/** The change history also lists a corrected customer or vehicle (AUT-4030). */
export type OrderHistoryField = IntakeValueField | 'customer' | 'vehicle'

export type IntakeValue = string | number | null

export const INTAKE_VALUE_LABEL_KEY = {
  callbackPhone: 'orderHeader.callbackPhone',
  approvalLimitCents: 'orderHeader.approvalLimit',
  odometer: 'orderHeader.mileage',
  fuelLevel: 'orderHeader.fuel',
  keyTag: 'orderHeader.keyTag',
} as const satisfies Record<IntakeValueField, string>

export const HISTORY_LABEL_KEY = {
  ...INTAKE_VALUE_LABEL_KEY,
  customer: 'orderPage.facts.customer',
  vehicle: 'orderPage.facts.vehicle',
} as const satisfies Record<OrderHistoryField, string>

const ORDER_COLUMN = {
  callbackPhone: 'callback_phone',
  approvalLimitCents: 'approval_limit_cents',
  odometer: 'odometer',
  fuelLevel: 'fuel_level',
  keyTag: 'key_tag',
} as const satisfies Record<IntakeValueField, keyof WorkshopOrder>

/** The phone number, the approval limit and the key tag can be removed again. */
export function isClearable(field: IntakeValueField): boolean {
  return field === 'callbackPhone' || field === 'approvalLimitCents' || field === 'keyTag'
}

export function intakeValueOf(order: WorkshopOrder, field: IntakeValueField): IntakeValue {
  const value = order[ORDER_COLUMN[field]]
  return typeof value === 'number' || (typeof value === 'string' && value !== '') ? value : null
}

/** Display text of a value; null when it is not set. */
export function intakeValueText(field: OrderHistoryField, value: IntakeValue): string | null {
  if (value === null) return null
  if (field === 'approvalLimitCents') return formatCurrency(Number(value) / 100)
  if (field === 'odometer') return formatOdometerKm(Number(value))
  if (field === 'fuelLevel') return `${value}%`
  return String(value)
}

type UnreadableFlags = { odometer_unreadable?: boolean; fuel_level_unreadable?: boolean }

/** AUT-3912: km or fuel ticked "not readable" and not entered since. */
export function missingReading(
  order: UnreadableFlags & { odometer?: number | null; fuel_level?: number | null },
  field: IntakeValueField,
): 'odometer' | 'fuel' | null {
  if (field === 'odometer') return order.odometer_unreadable && order.odometer == null ? 'odometer' : null
  if (field === 'fuelLevel') return order.fuel_level_unreadable && order.fuel_level == null ? 'fuel' : null
  return null
}

/** Text the editor starts with. */
export function intakeInputText(field: IntakeValueField, value: IntakeValue): string {
  if (value === null) return ''
  if (field !== 'approvalLimitCents') return String(value)
  const cents = Number(value)
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2).replace('.', ',')
}

function parseFuelLevel(text: string): number | null {
  if (!/^\d{1,3}$/.test(text)) return null
  const value = Number(text)
  return value <= 100 ? value : null
}

/** Value to send for the typed text; null when it is empty or invalid. */
export function parseIntakeValue(field: IntakeValueField, raw: string): IntakeValue {
  const text = raw.trim()
  if (!text) return null
  if (field === 'callbackPhone' || field === 'keyTag') return text
  if (field === 'odometer') return parseOdometer(text).value ?? null
  if (field === 'fuelLevel') return parseFuelLevel(text)
  const cents = eurosToCents(text)
  return cents === null || Number.isNaN(cents) ? null : cents
}

/** The reading a new odometer must not silently fall below: this order's or the vehicle's last known one. */
export function odometerReference(current: IntakeValue, lastKnown: number | null | undefined): number {
  return Math.max(typeof current === 'number' ? current : 0, lastKnown ?? 0)
}
