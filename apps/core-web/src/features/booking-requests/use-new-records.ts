import { useState } from 'react'

import type { BookingRequestItem } from '@/api/online-booking'
import type { AcceptSelection } from './accept-selection'
import {
  customerIssue,
  newRecordPayload,
  requestedValues,
  vehicleIssue,
  type NewRecordEdits,
  type NewRecordValues,
} from './new-record-fields'

/** Edit state of the values a new customer and vehicle are created with (AUT-3807). */
export function useNewRecords(request: BookingRequestItem, selection: AcceptSelection, onEdited: () => void) {
  const [edits, setEdits] = useState<NewRecordEdits>({})
  const requested = requestedValues(request)
  const values = { ...requested, ...edits }
  const create = {
    customer: selection.customer?.kind === 'new',
    company: selection.company === true,
    vehicle: selection.vehicle?.kind === 'new',
  }
  return {
    values,
    onEdit: (field: keyof NewRecordValues, value: string) => {
      onEdited()
      setEdits((prev) => ({ ...prev, [field]: value }))
    },
    issue:
      (create.customer ? customerIssue(values, edits, create.company) : null) ??
      (create.vehicle ? vehicleIssue(edits) : null),
    payload: newRecordPayload(requested, edits, create),
  }
}
