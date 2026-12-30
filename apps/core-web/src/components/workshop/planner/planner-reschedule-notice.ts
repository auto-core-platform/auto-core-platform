import * as React from 'react'
import { toast } from 'sonner'
import type { PlannerBooking } from '@/api/workshop'
import type { MoveAppointmentTarget, MoveWindow } from '@/features/workshop/reschedule/move-appointment'
import type { PickupChange } from './planner-pickup-offer'

/** The order a "Kunde informieren" dialog is about. */
export type RescheduleNoticeTarget = {
  orderId: string
  orderNumber: string
  customerName: string | null
  /** Set when the dialog follows a drag, so it can name both appointments and take the move back (AUT-4120). */
  move?: PlannerMove
}

/** A move the server accepted and that can still be taken back (AUT-4120). */
export type PlannerMove = {
  previousLabel: string
  nextLabel: string
  /** Remembers a pickup promise moved along, so `undo` restores it too (AUT-4146). */
  recordPickup: (change: PickupChange) => void
  /** Restores bay, start and end. Resolves to null on success, otherwise to the message to show. */
  undo: () => Promise<string | null>
  /** Shows the "moved" toast with "Rückgängig", unless the move was already taken back. */
  announce: () => void
}

/** How long the "moved" toast offers "Rückgängig" (AUT-4120). */
export const PLANNER_MOVE_UNDO_MS = 10_000

/** Ties the toast and the dialog to one undo: once the move is taken back, neither offers it again. */
export function createPlannerMove(input: {
  message: string
  undoLabel: string
  previousLabel: string
  nextLabel: string
  revert: (pickup?: PickupChange) => Promise<string | null>
}): PlannerMove {
  let toastId: string | number | undefined
  let undone = false
  let announced = false
  let pickup: PickupChange | undefined
  const undo = async () => {
    const failure = await input.revert(pickup)
    if (failure === null) {
      undone = true
      if (toastId !== undefined) toast.dismiss(toastId)
    }
    return failure
  }
  const announce = () => {
    // Closing while a choice is still saving calls this twice; one toast is enough.
    if (undone || announced) return
    announced = true
    toastId = toast.success(input.message, {
      duration: PLANNER_MOVE_UNDO_MS,
      action: {
        label: input.undoLabel,
        onClick: () => void undo().then((failure) => failure && toast.error(failure)),
      },
    })
  }
  const recordPickup = (change: PickupChange) => {
    pickup = change
  }
  return { previousLabel: input.previousLabel, nextLabel: input.nextLabel, undo, announce, recordPickup }
}

/** Opens the dialog for a planner card whose customer is not yet told about the move. */
export type PlannerRescheduleNoticeHandler = (target: RescheduleNoticeTarget) => void

export const PlannerRescheduleNoticeContext = React.createContext<PlannerRescheduleNoticeHandler | undefined>(
  undefined,
)

export function rescheduleNoticeTarget(booking: PlannerBooking): RescheduleNoticeTarget {
  return {
    orderId: booking.orderId,
    orderNumber: booking.orderNumber,
    customerName: booking.customer?.displayName ?? null,
  }
}

/**
 * A move of the start (date or time) of a customer appointment offers the notice; a bay change or a longer slot on
 * the same start does not (AUT-2078).
 */
export function movesCustomerAppointment(
  booking:
    | (Pick<PlannerBooking, 'status' | 'occupancyKind' | 'scheduledStartAt'> & { customer?: object | null })
    | undefined,
  newStartIso: string,
): boolean {
  return (
    booking !== undefined &&
    booking.customer !== null &&
    booking.customer !== undefined &&
    booking.status === 'SCHEDULED' &&
    booking.occupancyKind === 'BOOKING' &&
    Date.parse(booking.scheduledStartAt) !== Date.parse(newStartIso)
  )
}

/** The times of the order as a move saved it. */
export type SavedTimes = { bring_at?: string | Date | null }

/**
 * AUT-4622: the customer is told the bring time, not the start of the work. False only when the saved order has its
 * own bring time and still expects the customer then, so there is nothing to tell.
 */
export function toldTimeChanged(
  booking: Pick<PlannerBooking, 'scheduledStartAt' | 'bringAt'>,
  saved: SavedTimes | undefined,
): boolean {
  if (!saved?.bring_at) return true
  return Date.parse(booking.bringAt ?? booking.scheduledStartAt) !== new Date(saved.bring_at).getTime()
}

/** After "Termin verschieben" outside the planner grid: who still has to be told, or null. */
export function rescheduleNoticeAfterMove(
  moved: MoveAppointmentTarget,
  window: MoveWindow,
  saved: SavedTimes | undefined,
): RescheduleNoticeTarget | null {
  const startMoved = Date.parse(window.startAt) !== Date.parse(moved.startIso)
  const told = { scheduledStartAt: moved.startIso, bringAt: moved.bring?.bringAt || undefined }
  if (!startMoved || !toldTimeChanged(told, saved) || moved.status !== 'SCHEDULED' || !moved.customerName) return null
  return { orderId: moved.orderId, orderNumber: moved.orderNumber, customerName: moved.customerName }
}
