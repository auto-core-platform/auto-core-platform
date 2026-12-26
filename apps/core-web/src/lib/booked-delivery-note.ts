import { useState } from 'react'
import { getErrorBody, getErrorCode } from '@/lib/error-utils'

export interface BookedDeliveryNote {
  reference: string
  quantity: number
  bookedAt: string
  bookedBy: string | null
}

/** The earlier receipt named by a DELIVERY_NOTE_ALREADY_BOOKED answer (AUT-3133). */
function readBookedDeliveryNote(error: unknown): BookedDeliveryNote | null {
  if (getErrorCode(error) !== 'DELIVERY_NOTE_ALREADY_BOOKED') return null
  const body = getErrorBody(error) as { params?: Record<string, unknown> } | undefined
  const params = body?.params ?? (body as Record<string, unknown> | undefined) ?? {}
  return {
    reference: String(params.reference ?? ''),
    quantity: Number(params.quantity),
    bookedAt: String(params.bookedAt ?? ''),
    bookedBy: typeof params.bookedBy === 'string' ? params.bookedBy : null,
  }
}

/**
 * Remembers the refused delivery note number: while the typed number stays the same, the dialog shows the earlier
 * receipt and the next submit confirms the booking.
 */
export function useBookedDeliveryNote(open: boolean, typedReference: string) {
  const [refused, setRefused] = useState<{ reference: string; booked: BookedDeliveryNote } | null>(null)
  if (!open && refused) setRefused(null)
  const booked = refused && refused.reference === typedReference.trim() ? refused.booked : null

  return {
    booked,
    /** Request field of a confirmed booking. */
    confirmation: booked ? { confirmDuplicateDeliveryNote: true } : {},
    /** True when the error was the duplicate refusal; the dialog then needs no error toast. */
    capture: (error: unknown, reference: string): boolean => {
      const found = readBookedDeliveryNote(error)
      if (found) setRefused({ reference: reference.trim(), booked: found })
      return found !== null
    },
  }
}
