import type { BoardOrder } from '@/api/workshop'
import { WorkshopOrderIntakeDialog } from '@/components/workshop/WorkshopOrderIntakeDialog'

/** "Fahrzeug annehmen" from a board card: the same intake dialog as on the order page. */
export function BoardAcceptDialog({ order, onClose }: { order: BoardOrder | null; onClose: () => void }) {
  if (!order) return null
  return (
    <WorkshopOrderIntakeDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      initialVehicleId={order.vehicle.id}
      scheduledOrderId={order.id}
      offerCheckIn
    />
  )
}
