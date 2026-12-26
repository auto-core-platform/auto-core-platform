import type { PlannerGridResponse } from '@/api/workshop'
import { changedBringPayload, EMPTY_BRING_FIELDS, type BringFields } from '@/features/workshop/bring-time/bring-fields'
import { formatTimeInZone, parseHhMm } from '@/lib/format'
import { findMechanicAway, findMechanicOverlap } from '@/features/workshop/planner/planner-mechanic-check'
import { getEffectiveHours, outsideOpeningHours } from '@/features/workshop/planner/planner-hours'
import {
  addLocalDays,
  formatLocalDate,
  localDateRangeToUtc,
  parseLocalDate,
  zonedWallClockToUtc,
} from '@/features/workshop/planner/planner-time'
import { findOverlappingBooking } from '@/features/workshop/planner/usePlannerScheduledOrder'

/** The booked appointment a "Termin verschieben" dialog starts from. */
export type MoveAppointmentTarget = {
  orderId: string
  orderNumber: string
  status: string
  bayId: string
  mechanicId: string | null
  mechanicName: string | null
  startIso: string
  endIso: string
  customerName: string | null
  /** AUT-4622: the booked bring time; absent while the car comes at the start. */
  bring?: BringFields
}

export type MoveAppointmentFields = {
  date: string
  time: string
  durationMinutes: number
  bayId: string
  mechanicId: string | null
  bring: BringFields
}

export type MoveWindow = { startAt: string; endAt: string }

/** Same tolerance as the server, so a slot starting right now stays bookable. */
const PAST_START_TOLERANCE_MS = 15 * 60_000
const DURATION_CHOICES = [30, 60, 90, 120, 180, 240, 360, 480]

export function moveFieldsFrom(target: MoveAppointmentTarget, timezone: string): MoveAppointmentFields {
  return {
    date: formatLocalDate(new Date(target.startIso), timezone),
    time: formatTimeInZone(target.startIso, timezone) ?? '',
    durationMinutes: Math.round((Date.parse(target.endIso) - Date.parse(target.startIso)) / 60_000),
    bayId: target.bayId,
    mechanicId: target.mechanicId,
    bring: target.bring ?? EMPTY_BRING_FIELDS,
  }
}

/** The usual durations plus the booked one. */
export function moveDurationOptions(currentMinutes: number): number[] {
  return [...new Set([...DURATION_CHOICES, currentMinutes])].sort((a, b) => a - b)
}

/** The new window on the site clock, or null while date or time are missing. */
export function moveWindow(fields: MoveAppointmentFields, timezone: string): MoveWindow | null {
  if (!fields.date || !fields.time) return null
  const { year, month, day } = parseLocalDate(fields.date)
  const { hour, minute } = parseHhMm(fields.time)
  const start = zonedWallClockToUtc(timezone, year, month, day, hour, minute)
  const end = new Date(start.getTime() + fields.durationMinutes * 60_000)
  return { startAt: start.toISOString(), endAt: end.toISOString() }
}

function localDays(window: MoveWindow, timezone: string): string[] {
  const last = formatLocalDate(new Date(Date.parse(window.endAt) - 1), timezone)
  const days = [formatLocalDate(new Date(window.startAt), timezone)]
  while (days[days.length - 1]! < last) days.push(addLocalDays(days[days.length - 1]!, 1))
  return days
}

/** Planner query range covering every day of the new window. */
export function moveDayRange(window: MoveWindow | null, timezone: string): { from: string; to: string } {
  if (!window) return { from: '', to: '' }
  const days = localDays(window, timezone)
  return localDateRangeToUtc(days[0]!, addLocalDays(days[days.length - 1]!, 1), timezone)
}

export function isMoveUnchanged(target: MoveAppointmentTarget, fields: MoveAppointmentFields, window: MoveWindow): boolean {
  return (
    Date.parse(window.startAt) === Date.parse(target.startIso) &&
    Date.parse(window.endAt) === Date.parse(target.endIso) &&
    fields.bayId === target.bayId &&
    fields.mechanicId === target.mechanicId &&
    Object.keys(changedBringPayload(target.bring ?? EMPTY_BRING_FIELDS, fields.bring)).length === 0
  )
}

/** A new start in the past is refused by the server; an unchanged one may stay. */
export function isMoveStartPast(target: MoveAppointmentTarget, window: MoveWindow, now: Date): boolean {
  const start = Date.parse(window.startAt)
  return start !== Date.parse(target.startIso) && start < now.getTime() - PAST_START_TOLERANCE_MS
}

export type MoveDayCheck = {
  /** The workshop is closed on the start day: the server refuses the move. */
  closed: boolean
  /** The chosen bay is not an active bay (deactivated): the server refuses the move. */
  bayUnavailable: boolean
  /** A verified online booking request holds the bay: the server refuses the move. */
  bayHeld: boolean
  /** Order number that already holds the bay: the server refuses the move. */
  bayOrderNumber: string | null
  /** Opening hours of the start day when the window lies outside them: may be moved anyway. */
  outsideHours: string | null
  mechanicAway: boolean
  mechanicOrderNumber: string | null
}

/** Bay, absence and opening hours on the target day, from the planner data of that day. */
export function checkMoveDay(
  planner: PlannerGridResponse,
  orderId: string,
  fields: Pick<MoveAppointmentFields, 'bayId' | 'mechanicId'>,
  window: MoveWindow,
  timezone: string,
): MoveDayCheck {
  const { bays, bookings, openings, holidays, employeesAway, onlineRequests } = planner
  const date = formatLocalDate(new Date(window.startAt), timezone)
  const closed = getEffectiveHours(date, openings, holidays).isClosed
  const outside = outsideOpeningHours(new Date(window.startAt), new Date(window.endAt), openings, holidays, timezone)
  const slot = { ...window, ignoreOrderId: orderId }
  return {
    closed,
    bayUnavailable: !bays.some((bay) => bay.id === fields.bayId && bay.isActive),
    bayHeld: onlineRequests.some(
      (request) =>
        request.bayId === fields.bayId &&
        Date.parse(request.start) < Date.parse(window.endAt) &&
        Date.parse(request.end) > Date.parse(window.startAt),
    ),
    bayOrderNumber: findOverlappingBooking(bookings, slot, (booking) => booking.bayId === fields.bayId),
    outsideHours: !closed && outside ? `${outside.openTime}–${outside.closeTime}` : null,
    mechanicAway: localDays(window, timezone).some(
      (day) => findMechanicAway(employeesAway, fields.mechanicId, day, { ...window, timezone }) !== null,
    ),
    mechanicOrderNumber: findMechanicOverlap(bookings, fields.mechanicId, slot),
  }
}

/** Something the user may override with "Trotzdem verschieben". */
export function hasMoveWarning(check: MoveDayCheck | null): boolean {
  return Boolean(check && (check.outsideHours || check.mechanicAway || check.mechanicOrderNumber))
}
