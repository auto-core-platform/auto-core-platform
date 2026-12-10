import { useEffect, type Dispatch, type SetStateAction } from 'react'
import type { IntakeCustomerMode, IntakeTab, NewCustomerForm, NewVehicleForm } from '@/features/workshop/intake-form'
import { prefillFromSearch } from './quick-register-prefill'

type Args = {
  open: boolean
  initialTab?: IntakeTab
  /** The search term typed before opening: VIN, plate or last name fills the matching field (AUT-1949). */
  initialSearch?: string
  setActiveTab: (tab: IntakeTab) => void
  setCustomerMode: (mode: IntakeCustomerMode) => void
  setNewVehicle: Dispatch<SetStateAction<NewVehicleForm>>
  setNewCustomer: Dispatch<SetStateAction<NewCustomerForm>>
}

/** Opens the intake dialog on the tab of the entry point; a new vehicle starts with a new customer and the typed search term. */
export function useIntakeDialogPrefill({ open, initialTab, initialSearch, setActiveTab, setCustomerMode, setNewVehicle, setNewCustomer }: Args) {
  useEffect(() => {
    if (!open || !initialTab) return
    setActiveTab(initialTab)
    if (initialTab !== 'new-vehicle') return
    setCustomerMode('new')
    const { vin, plate, lastName } = prefillFromSearch(initialSearch)
    if (vin) setNewVehicle((vehicle) => ({ ...vehicle, vin }))
    if (plate) setNewVehicle((vehicle) => ({ ...vehicle, plate }))
    if (lastName) setNewCustomer((customer) => ({ ...customer, lastName }))
  }, [open, initialTab, initialSearch, setActiveTab, setCustomerMode, setNewVehicle, setNewCustomer])
}
