import { getErrorCode } from '@/lib/error-utils'

/** An accepted appointment keeps what it was before intake; only such an order offers the way back. */
export function isIntakeUndoOffered(order: { status: string; intakeUndoOffered?: boolean }): boolean {
  return Boolean(order.intakeUndoOffered) && (order.status === 'INTAKE' || order.status === 'IN_PROGRESS')
}

/** The old time is booked or held by now, so another one has to be picked. */
export function isSlotTaken(error: unknown): boolean {
  const code = getErrorCode(error)
  return code === 'WORKSHOP_BAY_OCCUPIED' || Boolean(code?.startsWith('WORKSHOP_BAY_HELD'))
}

const MIN_SLOT_MINUTES = 15
const MAX_SLOT_MINUTES = 12 * 60

/** Length of the old appointment, within what the slot search accepts. */
export function slotSearchMinutes(start?: string | null, end?: string | null): number {
  const minutes = start && end ? Math.round((Date.parse(end) - Date.parse(start)) / 60_000) : 60
  return Math.min(MAX_SLOT_MINUTES, Math.max(MIN_SLOT_MINUTES, minutes))
}
