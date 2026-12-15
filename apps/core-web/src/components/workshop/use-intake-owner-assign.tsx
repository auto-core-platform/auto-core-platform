import type { Dispatch, ReactElement, SetStateAction } from 'react'
import type { Customer, Vehicle } from '@/api/types'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { useCanAssignIntakeOwner, useIntakeAssignOwner } from '@/pages/workshop/IntakeAssignOwner'

type ExistingVehicle = Vehicle & { customer: Customer | null }

/** "Kunde zuordnen" for a vehicle picked in the intake dialog: the saved customer lands on the selection, no reload. */
export function useIntakeOwnerAssign(
  selectedVehicle: ExistingVehicle | null,
  setSelectedVehicle: Dispatch<SetStateAction<ExistingVehicle | null>>,
): { onAssignOwner: (() => void) | undefined; assignDialog: ReactElement } {
  const canAssign = useCanAssignIntakeOwner()
  const { openAssign, assignDialog } = useIntakeAssignOwner(({ customer }) =>
    setSelectedVehicle((current) => (current ? { ...current, customer } : current)),
  )
  const vehicle = canAssign ? selectedVehicle : null
  return {
    onAssignOwner: vehicle ? () => openAssign({ id: vehicle.id, description: formatVehicleLabel(vehicle) }) : undefined,
    assignDialog,
  }
}
