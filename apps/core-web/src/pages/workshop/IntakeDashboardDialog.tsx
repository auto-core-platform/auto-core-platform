import { WorkshopOrderIntakeDialog } from '@/components/workshop/WorkshopOrderIntakeDialog'
import type { IntakeSelectedVehicle } from './use-intake-dashboard-prefill'

type Props = {
  registerOpen: boolean
  selectedVehicle: IntakeSelectedVehicle | null
  /** "+ Fahrzeug" on a customer card: the vehicle is registered for this customer. */
  registerCustomerId?: string
  search: string
  onClose: () => void
}

/** The shared intake dialog for the intake page: new vehicle for "Schnellanlage", the picked vehicle for "Service". */
export function IntakeDashboardDialog({ registerOpen, selectedVehicle, registerCustomerId, search, onClose }: Props) {
  return (
    <WorkshopOrderIntakeDialog
      open={registerOpen || selectedVehicle !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      initialVehicleId={selectedVehicle?.id}
      initialTab={registerOpen && !selectedVehicle ? 'new-vehicle' : undefined}
      initialCustomerId={registerCustomerId}
      initialSearch={search}
      offerCheckIn
    />
  )
}
