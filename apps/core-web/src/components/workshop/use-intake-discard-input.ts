import { useRef } from 'react'
import { emptyCustomerForm, emptyVehicleForm } from '@/features/workshop/intake-form'
import type { IntakeTab, NewCustomerForm, NewVehicleForm } from '@/features/workshop/intake-form'
import { prefillFromSearch } from './quick-register-prefill'

type Input = {
  newVehicle: NewVehicleForm
  newCustomer: NewCustomerForm
  odometer: string
  fuelLevel: string
  unreadable: object
  commitmentsChanged: boolean
  textsChanged: boolean
  loanerRequested: boolean
  payerChanged: boolean
  whoPaysChanged: boolean
  blockOverride: boolean
  blockOverrideReason: string
  /** The "blocked payer" notice keeps its own pick and exception (AUT-4624). */
  payerBlockOtherPayer: object | null
  payerBlockOverride: boolean
  payerBlockOverrideReason: string
}

/** What the forms hold right after opening: the search term typed before is a prefill, not input. */
function prefilledForms(initialTab: IntakeTab | undefined, initialSearch: string | undefined) {
  const { vin = '', plate = '', lastName = '' } = initialTab === 'new-vehicle' ? prefillFromSearch(initialSearch) : {}
  return {
    newVehicle: { ...emptyVehicleForm(), vin, plate },
    newCustomer: { ...emptyCustomerForm(), lastName },
  }
}

/**
 * AUT-3921: the input the intake dialog would lose on close, for `useDiscardConfirm`. The customer completion and
 * the Zulassungsschein step keep their own state: wrap them so that any change in them counts (`markInnerInput`).
 * The vehicle search and the picked hit are lookups, not input.
 */
export function useIntakeDiscardInput(entry: { initialTab?: IntakeTab; initialSearch?: string }) {
  const inner = useRef(false)
  return {
    markInnerInput: () => {
      inner.current = true
    },
    resetInnerInput: () => {
      inner.current = false
    },
    read: (input: Input) =>
      [{ ...input, inner: inner.current }, prefilledForms(entry.initialTab, entry.initialSearch)] as const,
  }
}
