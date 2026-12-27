import type { VehicleSale, VehicleStockDetail } from '@/api/vehicle-stock'
import { useExpiredReservationGate } from './ExpiredReservationGate'
import { useVehicleSaleAutosave } from './useVehicleSaleAutosave'
import type { useVehicleSaleForm } from './useVehicleSaleForm'

/** The draft autosave, held back while an expired reservation of another customer is still on the car (AUT-3596). */
export function useReservationGatedAutosave({
  routeSaleId,
  existing,
  vehicle,
  form,
  locked,
}: {
  routeSaleId: string
  existing: VehicleSale | undefined
  vehicle: VehicleStockDetail | undefined
  form: ReturnType<typeof useVehicleSaleForm>
  locked: boolean
}) {
  const reservation = useExpiredReservationGate({ vehicle, buyer: form.customer, sale: existing, locked })
  const draft = useVehicleSaleAutosave({
    routeSaleId,
    existing,
    facts: form.facts,
    enabled: reservation.editable && form.hasRequiredFacts && form.garantie.valid,
    onCreated: form.adoptSale,
  })
  // A new sale held back is stored nowhere, and the autosave only reports edits of a stored one: leaving must ask.
  const heldReason = !draft.saleId && form.hasRequiredFacts ? reservation.pendingReason : null
  return {
    draft: heldReason ? { ...draft, hasUnsavableEdit: () => true, failureReason: heldReason } : draft,
    reservationNotice: reservation.notice,
  }
}
