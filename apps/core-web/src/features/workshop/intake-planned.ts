import type { IntakeTab } from '@/features/workshop/intake-form'
import { fromLocalDateTimeValue } from '@/features/workshop/intake-commitments'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'

export interface PlannedIntakeInput {
  /** "Termin ab" as typed (`YYYY-MM-DDTHH:mm` in the shop's zone, or empty). */
  appointment: string
  tab: IntakeTab
  /** The intake takes over an existing appointment: the car is here. */
  takesOver: boolean
  pickerlMode: boolean
}

/**
 * AUT-2836: an appointment in the future means the car is not in the shop yet. The intake then creates a planned
 * order, and km and fuel are recorded by "Fahrzeug annehmen".
 */
export function isPlannedIntake({ appointment, tab, takesOver, pickerlMode }: PlannedIntakeInput, now: Date = new Date()): boolean {
  if (takesOver || pickerlMode || tab === 'registration-document') return false
  const start = fromLocalDateTimeValue(appointment, DEFAULT_TIME_ZONE)
  return start !== null && new Date(start) > now
}

/** The create-payload part of a planned order; nothing otherwise, so the server's default (intake) applies. */
export function plannedOrderPayload(planned: boolean): { status?: 'SCHEDULED' } {
  return planned ? { status: 'SCHEDULED' } : {}
}

/** "Später am Tablet" and the jump to the check-in need the car: never offered for a planned order. */
export function offersCheckIn(entryPointOffers: boolean, planned: boolean): boolean {
  return entryPointOffers && !planned
}
