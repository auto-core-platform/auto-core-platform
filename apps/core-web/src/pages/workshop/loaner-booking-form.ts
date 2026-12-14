/** Notes as the API stores them: trimmed, empty means "no note". */
export function normalizeBookingNotes(value: string): string | null {
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

/** True when both `datetime-local` values are valid and the end lies after the start. */
export function isValidBookingRange(from: string, to: string): boolean {
  const start = new Date(from)
  const end = new Date(to)
  return !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && end > start
}

export const BOOKING_NOTE_PREVIEW_LENGTH = 80

/** The note cut at a word edge for the preview, or null when it fits. */
export function previewBookingNote(note: string): string | null {
  if (note.length <= BOOKING_NOTE_PREVIEW_LENGTH) return null
  const cut = note.slice(0, BOOKING_NOTE_PREVIEW_LENGTH)
  const lastSpace = cut.lastIndexOf(' ')
  return `${(lastSpace > BOOKING_NOTE_PREVIEW_LENGTH / 2 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`
}

export type BookingFormInput = {
  creatingWithoutVehicle: boolean
  customerId: string | undefined
  plannedFrom: string
  plannedTo: string
}

export type BookingFormProblem = 'noVehicle' | 'noCustomer' | 'badRange'

/** The first problem that blocks saving, or null when the form can be sent. */
export function bookingFormError(input: BookingFormInput): BookingFormProblem | null {
  if (input.creatingWithoutVehicle) return 'noVehicle'
  if (!input.customerId) return 'noCustomer'
  if (!isValidBookingRange(input.plannedFrom, input.plannedTo)) return 'badRange'
  return null
}

type BookingFields = {
  plannedFrom: string
  plannedTo: string
  workshopOrderId: string | null
  notes: string | null
}

/** Only what differs from the saved booking, so a note-only edit does not touch (and re-check) the period. */
export function changedBookingFields(
  saved: { plannedFrom: string; plannedTo: string; workshopOrderId: string | null; notes?: string | null },
  next: BookingFields,
): Partial<BookingFields> {
  // `datetime-local` has minute precision: a stored seconds value must not count as a changed period.
  const minute = (value: string) => Math.floor(new Date(value).getTime() / 60_000)
  const same = (a: string, b: string) => minute(a) === minute(b)
  return {
    ...(same(saved.plannedFrom, next.plannedFrom) ? {} : { plannedFrom: next.plannedFrom }),
    ...(same(saved.plannedTo, next.plannedTo) ? {} : { plannedTo: next.plannedTo }),
    ...(saved.workshopOrderId === next.workshopOrderId ? {} : { workshopOrderId: next.workshopOrderId }),
    ...(normalizeBookingNotes(saved.notes ?? '') === next.notes ? {} : { notes: next.notes }),
  }
}
