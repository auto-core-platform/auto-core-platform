import { useEffect, type Dispatch, type SetStateAction } from 'react'
import type { IntakeCustomerMode, IntakeTab, NewVehicleForm } from '@/features/workshop/intake-form'

type Args = {
  open: boolean
  initialTab?: IntakeTab
  initialVin?: string
  setActiveTab: (tab: IntakeTab) => void
  setCustomerMode: (mode: IntakeCustomerMode) => void
  setNewVehicle: Dispatch<SetStateAction<NewVehicleForm>>
}

/** Opens the intake dialog on the tab of the entry point; a new vehicle starts with a new customer and the typed VIN. */
export function useIntakeDialogPrefill({ open, initialTab, initialVin, setActiveTab, setCustomerMode, setNewVehicle }: Args) {
  useEffect(() => {
    if (!open || !initialTab) return
    setActiveTab(initialTab)
    if (initialTab !== 'new-vehicle') return
    setCustomerMode('new')
    if (initialVin) setNewVehicle((vehicle) => ({ ...vehicle, vin: initialVin }))
  }, [open, initialTab, initialVin, setActiveTab, setCustomerMode, setNewVehicle])
}
