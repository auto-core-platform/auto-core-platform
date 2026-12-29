import type { TFunction } from 'i18next'
import type { AppointmentType } from '@/api/online-booking'
import type { PlannerBooking, PlannerGridResponse } from '@/api/workshop'
import { findOverlappingBooking } from '@/features/workshop/planner/usePlannerScheduledOrder'
import type { PlannerBayLike } from './planner-bay-label'

/** The bay kind the appointment type of an order or a new booking needs (AUT-4141). */
export type BayRequirement = NonNullable<PlannerBooking['bayRequirement']>

/** The requirement of a chosen appointment type; none for a type without a required kind. */
function typeBayRequirement(
  type: { name: string; requiredBayKind?: BayRequirement['kind'] | null } | undefined,
): BayRequirement | undefined {
  return type?.requiredBayKind ? { kind: type.requiredBayKind, typeName: type.name } : undefined
}

/** What the create sheet needs: the order to schedule carries it, a new order takes it from the chosen type. */
export function sheetBayRequirement(
  order: { orderId?: string; bayRequirement?: BayRequirement } | null,
  types: AppointmentType[],
  typeId: string,
): BayRequirement | undefined {
  return order?.orderId ? order.bayRequirement : typeBayRequirement(types.find((type) => type.id === typeId))
}

export function fitsBayRequirement(requirement: BayRequirement, bayId: string, bays: PlannerBayLike[]): boolean {
  return bays.some((bay) => bay.id === bayId && bay.kind === requirement.kind)
}

export type FittingBayQuery = {
  requirement: BayRequirement
  bays: PlannerBayLike[]
  bookings: PlannerBooking[]
  onlineRequests?: PlannerGridResponse['onlineRequests']
  startAt: string
  endAt: string
  /** The order being booked or moved: its own booking does not occupy a bay. */
  ignoreOrderId?: string
}

/** First active bay of the needed kind that is free for the whole window; none without a valid window. */
export function findFreeFittingBay(query: FittingBayQuery): PlannerBayLike | undefined {
  const { requirement, bays, bookings, onlineRequests = [], startAt, endAt, ignoreOrderId } = query
  if (!startAt || !endAt || Date.parse(endAt) <= Date.parse(startAt)) return undefined
  return bays.find(
    (bay) =>
      bay.kind === requirement.kind &&
      bay.isActive !== false &&
      !findOverlappingBooking(bookings, { startAt, endAt, ignoreOrderId }, (booking) => booking.bayId === bay.id) &&
      !onlineRequests.some(
        (request) =>
          request.bayId === bay.id &&
          Date.parse(request.start) < Date.parse(endAt) &&
          Date.parse(request.end) > Date.parse(startAt),
      ),
  )
}

/** "Achsvermessung braucht den Achsmessstand". */
export function bayFitMessage(requirement: BayRequirement, t: TFunction<'workshop'>): string {
  return t(`planner.bayFit.${requirement.kind}`, { type: requirement.typeName })
}
