import { addDays, format } from 'date-fns'

import { getErrorBody, getErrorCode } from '@/lib/error-utils'
import { viennaToday } from '@/lib/remaining-days'
import type {
  DepositMethod,
  DepositResolution,
  PayBackMethod,
  VehicleStockDetail,
  VehicleStockRow,
} from '@/api/vehicle-stock'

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

/** True for a set day (`yyyy-MM-dd`) before today in Vienna. */
export function isPastDay(day: string, now: Date = new Date()): boolean {
  return day !== '' && day < viennaToday(now)
}

/** The day the dialog starts with: the stored one while it can still be saved, else the suggestion. */
export function initialReservationUntil(until: string | null | undefined, now: Date): string {
  const day = reservationDay(until)
  return day && day >= viennaToday(now) ? day : defaultReservationUntil(now)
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

export function depositText(deposit: VehicleStockDetail['reservation_deposit']): string {
  if (deposit == null || Number(deposit) === 0) return ''
  return String(Number(deposit))
}

/** The deposit as the reservation form holds it; `deposit` "" means none. */
export type DepositDraft = {
  deposit: string
  method: DepositMethod | ''
  receivedOn: string
  receiptNumber: string
}

export function emptyDeposit(): DepositDraft {
  return { deposit: '', method: '', receivedOn: format(new Date(), ISO_DAY), receiptNumber: '' }
}

export function depositDraft(vehicle: VehicleStockDetail): DepositDraft {
  const empty = emptyDeposit()
  return {
    deposit: depositText(vehicle.reservation_deposit),
    method: vehicle.reservation_deposit_method ?? '',
    receivedOn: vehicle.reservation_deposit_received_on ?? empty.receivedOn,
    receiptNumber: vehicle.reservation_deposit_receipt_number ?? '',
  }
}

export const hasDeposit = (draft: Pick<DepositDraft, 'deposit'>) => Number(draft.deposit) > 0

/**
 * The money on the reservation written against (a re-read after a conflict may only now name it) and whether
 * it leaves: another customer, or the amount removed.
 */
export function depositLeaving(
  vehicle: VehicleStockDetail,
  seen: SeenReservation,
  customerId: string | undefined,
  draft: DepositDraft,
) {
  const same = (vehicle.reserved_at ?? null) === seen.reservedAt
  const held = same ? depositText(vehicle.reservation_deposit) : seen.deposit
  const unclear = Number.isNaN(Number(draft.deposit))
  const moves = customerId !== seen.customerId || !hasDeposit(draft)
  return { held, leaving: hasDeposit({ deposit: held }) && !unclear && moves }
}

/** What happens with money that leaves the reservation; `method` only matters when it is paid back. */
export type DepositAnswer = { resolution: DepositResolution | null; method: PayBackMethod | null }

export const NO_DEPOSIT_ANSWER: DepositAnswer = { resolution: null, method: null }

/** Which half of the answer is still missing; null when it is complete. */
export function missingAnswer({ resolution, method }: DepositAnswer): 'resolution' | 'payBackMethod' | null {
  if (!resolution) return 'resolution'
  return resolution === 'PAID_BACK' && !method ? 'payBackMethod' : null
}

/** The answer's fields of a write; nothing while no money leaves. */
export function answerPatch({ resolution, method }: DepositAnswer) {
  return {
    ...(resolution ? { reservation_deposit_resolution: resolution } : {}),
    ...(resolution === 'PAID_BACK' && method ? { reservation_deposit_payback_method: method } : {}),
  }
}

/**
 * The draft writes no money anew: it is the stored deposit as it is, or only adds the payment type an old one
 * lacks (AUT-4688). The API holds the same rule.
 */
export function keepsStoredDeposit(draft: DepositDraft, seen: SeenReservation, customerId: string | undefined): boolean {
  if (customerId !== seen.customerId || !hasDeposit(seen)) return false
  if (Number(draft.deposit) !== Number(seen.deposit) || draft.receivedOn !== seen.receivedOn) return false
  return seen.method === '' || (draft.method === seen.method && draft.receiptNumber.trim() === seen.receiptNumber)
}

/** Why the register rules of the site refuse this cash or card money; null when they do not. */
export function registerBlock(
  draft: DepositDraft,
  { acpRegister, stored }: { acpRegister: boolean; stored: boolean },
): 'bankOnly' | 'receipt' | null {
  if (stored || !hasDeposit(draft) || (draft.method !== 'CASH' && draft.method !== 'CARD')) return null
  if (acpRegister) return 'bankOnly'
  return draft.receiptNumber.trim() ? null : 'receipt'
}

/** The deposit part of a reservation write. */
export function depositPatch(draft: DepositDraft, leaving: DepositAnswer) {
  const answer = answerPatch(leaving)
  if (!hasDeposit(draft)) {
    return { reservation_deposit: draft.deposit === '' ? null : Number(draft.deposit), ...answer }
  }
  return {
    reservation_deposit: Number(draft.deposit),
    reservation_deposit_method: draft.method || null,
    reservation_deposit_received_on: draft.receivedOn || null,
    reservation_deposit_receipt_number:
      draft.method === 'BANK_TRANSFER' ? null : draft.receiptNumber.trim() || null,
    ...answer,
  }
}

/** The reservation a screen showed when the user decided on a write. */
export type SeenReservation = DepositDraft & {
  customerId: string | null
  reservedAt: string | null
}

export function seenReservation(vehicle: VehicleStockDetail): SeenReservation {
  return {
    customerId: vehicle.reserved_for_customer_id ?? vehicle.reserved_for_customer?.id ?? null,
    reservedAt: vehicle.reserved_at ?? null,
    ...depositDraft(vehicle),
  }
}

export function expectedReservation(seen: SeenReservation) {
  return { expected_reserved_for_customer_id: seen.customerId, expected_reserved_at: seen.reservedAt }
}

/** The reservation that got there first; all fields are null when it was released meanwhile. */
export type ReservationConflict = {
  customerId: string | null
  customerName: string | null
  reservedByName: string | null
  reservedAt: string | null
}

export function reservationConflict(error: unknown): ReservationConflict | null {
  if (getErrorCode(error) !== 'VEHICLE_RESERVATION_CHANGED') return null
  const body = (getErrorBody(error) ?? {}) as Record<string, unknown>
  const text = (key: string) => (typeof body[key] === 'string' ? (body[key] as string) : null)
  return {
    customerId: text('customerId'),
    customerName: text('customerName'),
    reservedByName: text('reservedByName'),
    reservedAt: text('reservedAt'),
  }
}
