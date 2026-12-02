import { useCustomer } from '@/api/customers'
import { useSalesOrder } from '@/api/sales-orders'
import { useTyreSet } from '@/api/tyre-storage'
import { useCreditNote } from '@/api/useCreditNotes'
import { useVehicle } from '@/api/vehicles'
import { useWorkshopOrder } from '@/api/workshop'
import {
  useWorkshopEstimateVersion,
  useWorkshopOrderEstimate,
} from '@/api/workshop-estimates'
import { useWarrantyClaims } from '@/api/warranty-claims'
import { useLoanerBooking, useLoanerBookings, useLoanerFleet } from '@/api/loaner-vehicles'
import type { GlobalSearchRecordRef } from './global-search-record-route'

/** The id of the record when the palette is open on a record of that entity, else an empty id (no fetch). */
function idOfEntity(recordRef: GlobalSearchRecordRef | null, entity: GlobalSearchRecordRef['entity'], enabled: boolean) {
  return enabled && recordRef?.entity === entity ? recordRef.id : ''
}

/**
 * Lists behind the sub-menu actions: the order's warranty claims, and the loaner fleet and bookings. The
 * loaner page has page-level actions without a focused row, so its lists load whenever it is the record page.
 */
function usePaletteActionLists(recordRef: GlobalSearchRecordRef | null, enabled: boolean) {
  const warrantyClaimsQuery = useWarrantyClaims(idOfEntity(recordRef, 'workshop_order', enabled))
  const loanerEnabled = enabled && recordRef?.entity === 'loaner_vehicle'
  const loanerFleetQuery = useLoanerFleet(undefined, { enabled: loanerEnabled })
  const loanerBookingsQuery = useLoanerBookings(undefined, { enabled: loanerEnabled })
  return {
    warrantyClaims: warrantyClaimsQuery.data?.data,
    loanerFleet: loanerFleetQuery.data?.data,
    loanerBookings: loanerBookingsQuery.data?.data,
    isLoadingLoaners: loanerFleetQuery.isLoading || loanerBookingsQuery.isLoading,
  }
}

export function useGlobalSearchRecordData(recordRef: GlobalSearchRecordRef | null, enabled: boolean) {
  const workshopOrderId = idOfEntity(recordRef, 'workshop_order', enabled)
  const workshopOrderQuery = useWorkshopOrder(workshopOrderId)
  const workshopOrderEstimateQuery = useWorkshopOrderEstimate(workshopOrderId)
  const { isLoadingLoaners, ...actionLists } = usePaletteActionLists(recordRef, enabled)
  const loanerBookingQuery = useLoanerBooking(idOfEntity(recordRef, 'loaner_booking', enabled))
  const customerQuery = useCustomer(idOfEntity(recordRef, 'customer', enabled))
  const vehicleQuery = useVehicle(idOfEntity(recordRef, 'vehicle', enabled))
  const estimateQuery = useWorkshopEstimateVersion(idOfEntity(recordRef, 'estimate', enabled) || null)
  const tyreSetQuery = useTyreSet(idOfEntity(recordRef, 'tyre_set', enabled))
  const creditNoteQuery = useCreditNote(idOfEntity(recordRef, 'credit_note', enabled))
  const salesOrderQuery = useSalesOrder(idOfEntity(recordRef, 'sales_order', enabled))

  const loadingByEntity: Record<GlobalSearchRecordRef['entity'], boolean> = {
    workshop_order: workshopOrderQuery.isLoading || workshopOrderEstimateQuery.isLoading,
    customer: customerQuery.isLoading,
    vehicle: vehicleQuery.isLoading,
    estimate: estimateQuery.isLoading,
    tyre_set: tyreSetQuery.isLoading,
    loaner_vehicle: isLoadingLoaners,
    loaner_booking: loanerBookingQuery.isLoading,
    credit_note: creditNoteQuery.isLoading,
    sales_order: salesOrderQuery.isLoading,
  }

  return {
    order: workshopOrderQuery.data,
    workOrderEstimate: workshopOrderEstimateQuery.data,
    ...actionLists,
    loanerBooking: loanerBookingQuery.data,
    customer: customerQuery.data,
    vehicle: vehicleQuery.data,
    estimate: estimateQuery.data,
    tyreSet: tyreSetQuery.data,
    creditNote: creditNoteQuery.data,
    salesOrder: salesOrderQuery.data,
    isLoadingContext: enabled && Boolean(recordRef && loadingByEntity[recordRef.entity]),
  }
}
