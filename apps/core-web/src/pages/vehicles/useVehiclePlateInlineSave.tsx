import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { usePlateConflict } from '@/components/vehicles/use-plate-conflict'
import { VehiclePlateConflictNotice } from '@/components/vehicles/VehiclePlateConflictNotice'

/**
 * Inline plate edit on the vehicle detail (AUT-1748): a plate that another vehicle already carries is not saved
 * at once. A notice names that vehicle and offers to open it or to save anyway.
 */
export function useVehiclePlateInlineSave(options: {
  vehicleId: string
  currentPlate?: string | null
  save: (nextValue: string) => Promise<void>
}) {
  const { vehicleId, currentPlate, save } = options
  const navigate = useNavigate()
  const plateConflict = usePlateConflict({ excludeVehicleId: vehicleId, originalPlate: currentPlate })
  const [pending, setPending] = useState<string | null>(null)

  const savePlate = async (nextValue: string) => {
    if (await plateConflict.check(nextValue)) {
      setPending(nextValue)
      return
    }
    setPending(null)
    await save(nextValue)
  }

  const dismiss = () => {
    plateConflict.clear()
    setPending(null)
  }

  const notice =
    pending !== null ? (
      <VehiclePlateConflictNotice
        conflict={plateConflict.conflict}
        isEdit
        onOpen={() => {
          const id = plateConflict.conflict?.id
          dismiss()
          navigate(`/vehicles/${id}`)
        }}
        onConfirm={() => {
          const value = pending
          plateConflict.acknowledge(value)
          setPending(null)
          void save(value).catch(() => undefined)
        }}
        onDismiss={dismiss}
      />
    ) : null

  return { savePlate, notice }
}
