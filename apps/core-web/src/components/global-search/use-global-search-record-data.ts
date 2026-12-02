import type { CustomerDetailResponse } from '@/pages/customers/customer-detail-model'
import { useCustomer, useCustomerNotes } from '@/api/customers'
import { useInvoice } from '@/api/sales'
import { useSalesOrder } from '@/api/sales-orders'
import { useTyreSet } from '@/api/tyre-storage'
import { useCreditNote } from '@/api/useCreditNotes'
import { useOpenPickerlWorkshopOrder, useVehicle, useVehicleParties } from '@/api/vehicles'
import { useInspectionSourceConnections } from '@/api/vehicle-inspection-imports'
import { canManageCustomerNotes, canManageVehicleParties } from '@/features/actions/action-role-predicates'
import { canRecordVehicleInspection } from '@/components/vehicles/vehicle-pickerl-permissions'
import { useWorkshopOrder } from '@/api/workshop'
import { useWorkshopEstimateVersion } from '@/api/workshop-estimates'
import type { GlobalSearchRecordRef } from './global-search-record-route'

/** The id of the record when the palette is open on a record of that entity, else an empty id (no fetch). */
function idOfEntity(recordRef: GlobalSearchRecordRef | null, entity: GlobalSearchRecordRef['entity'], enabled: boolean) {
  return enabled && recordRef?.entity === entity ? recordRef.id : ''
}

function useVehiclePaletteData(vehicleId: string, role: string | undefined, inspectionEnabled: boolean) {
  const vehicleQuery = useVehicle(vehicleId)
  const vehicleParties = useVehicleParties(canManageVehicleParties(role) ? vehicleId : '')
  const canInspectVehicle = inspectionEnabled && canRecordVehicleInspection(role) && Boolean(vehicleId)
  const inspectionConnections = useInspectionSourceConnections(canInspectVehicle)
  const openInspectionOrder = useOpenPickerlWorkshopOrder(canInspectVehicle ? vehicleId : '')
  return {
    query: vehicleQuery,
    parties: vehicleParties.data?.data,
    ...(canInspectVehicle ? {
      inspection: {
        connectionId: inspectionConnections.data?.data[0]?.id,
        openOrder: openInspectionOrder.data,
      },
    } : {}),
  }
}

export function useGlobalSearchRecordData(recordRef: GlobalSearchRecordRef | null, enabled: boolean, role: string | undefined, inspectionEnabled: boolean) {
  const workshopOrderQuery = useWorkshopOrder(idOfEntity(recordRef, 'workshop_order', enabled))
  const customerId = idOfEntity(recordRef, 'customer', enabled)
  const customerQuery = useCustomer<CustomerDetailResponse>(customerId)
  const customerNotes = useCustomerNotes(customerId, canManageCustomerNotes(role))
  const vehicleId = idOfEntity(recordRef, 'vehicle', enabled)
  const { query: vehicleQuery, parties: vehicleParties, inspection } = useVehiclePaletteData(vehicleId, role, inspectionEnabled)
  const estimateQuery = useWorkshopEstimateVersion(idOfEntity(recordRef, 'estimate', enabled) || null)
  const tyreSetQuery = useTyreSet(idOfEntity(recordRef, 'tyre_set', enabled))
  const creditNoteQuery = useCreditNote(idOfEntity(recordRef, 'credit_note', enabled))
  const invoiceQuery = useInvoice(
    enabled && recordRef?.entity === 'invoice' && recordRef.fromList ? recordRef.id : '',
  )
  const salesOrderQuery = useSalesOrder(idOfEntity(recordRef, 'sales_order', enabled))

  const loadingByEntity: Record<GlobalSearchRecordRef['entity'], boolean> = {
    workshop_order: workshopOrderQuery.isLoading,
    customer: customerQuery.isLoading,
    vehicle: vehicleQuery.isLoading,
    estimate: estimateQuery.isLoading,
    tyre_set: tyreSetQuery.isLoading,
    credit_note: creditNoteQuery.isLoading,
    sales_order: salesOrderQuery.isLoading,
    invoice: invoiceQuery.isLoading,
  }

  return {
    order: workshopOrderQuery.data,
    customer: customerQuery.data,
    customerNotes: customerNotes.data?.data,
    vehicle: vehicleQuery.data,
    vehicleParties,
    inspection,
    estimate: estimateQuery.data,
    tyreSet: tyreSetQuery.data,
    creditNote: creditNoteQuery.data,
    salesOrder: salesOrderQuery.data,
    invoice: invoiceQuery.data,
    isLoadingContext: enabled && Boolean(recordRef && loadingByEntity[recordRef.entity]),
  }
}
