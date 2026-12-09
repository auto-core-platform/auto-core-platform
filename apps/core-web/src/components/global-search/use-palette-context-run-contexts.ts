import { vendorDeleteErrorMessage } from '@/pages/vendors/vendor-delete-error'
import { useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useDeletePOItem, useDeletePurchaseOrder, useMarkPOSent } from '@/api/purchase-orders'
import { useDeleteVendor } from '@/api/vendors'
import { useCustomerNoteActionMutations } from '@/features/actions/customer-note-actions'
import { useVehiclePartyEnd } from '@/features/actions/customer-vehicle-page-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { buildActionDialogHref } from '@/features/actions/use-action-dialog-param'
import { useInvoicePdfActionContext } from '@/features/actions/invoice-actions'
import {
  openPurchaseOrderDialogParam,
  runPurchaseOrderDetailMarkSent,
  type PurchaseOrderDetailActionRecord,
} from '@/features/actions/purchasing-vendor-actions'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { usePdfDownload } from '@/hooks/usePdfDownload'
import { useWorkOrderActionRunContext } from '@/features/actions/use-work-order-action-run-context'
import { useStartVehicleStockPrep } from '@/features/actions/vehicle-stock-actions'
import { useCustomerDeleteHandler } from '@/pages/customers/use-customer-delete-handler'
import { useSalesOrderPaletteRunContext } from '@/pages/sales-orders/use-sales-order-palette-run-context'

import type { PaletteContextTranslations } from './use-palette-context-translations'

export function usePaletteContextRunContexts(
  { customers: tCustomers, vehicles: tVehicles, finance: tFinance, sales: tSales }: PaletteContextTranslations,
  vehicleId: string,
  customerId: string,
) {
  const navigate = useNavigate()
  const location = useLocation()
  const { onEnd: onEndParty } = useVehiclePartyEnd(vehicleId)
  const notes = useCustomerNoteActionMutations(customerId)
  const handleCustomerDelete = useCustomerDeleteHandler()
  const salesOrder = useSalesOrderPaletteRunContext(tSales)
  const markAsSent = useMarkPOSent()
  const deletePurchaseOrder = useDeletePurchaseOrder()
  const deletePOItem = useDeletePOItem()
  const deleteVendor = useDeleteVendor()
  const workshop = useWorkOrderActionRunContext()
  const creditNotePdf = usePdfDownload()
  const { runContext: invoice, isLoading: isDownloadingInvoice } = useInvoicePdfActionContext()
  const startPrep = useStartVehicleStockPrep()

  return {
    customer: { navigate, location, onDelete: handleCustomerDelete, t: tCustomers, notes },
    vehicle: { navigate, location, pathname: location.pathname, onEndParty, t: tVehicles },
    workshop,
    estimate: { navigate },
    tyreSet: { navigate },
    creditNote: { t: tFinance, generateAndDownload: creditNotePdf.download },
    salesOrder,
    purchaseOrder: {
      navigate,
      onMarkAsSent: (po: PurchaseOrderDetailActionRecord) => {
        if (runPurchaseOrderDetailMarkSent(po.id)) return
        toast.promise(markAsSent.mutateAsync(po.id), {
          loading: tFinance('purchaseOrders.detail.toast.markingSent'),
          success: tFinance('purchaseOrders.detail.toast.markedSent'),
          error: tFinance('purchaseOrders.detail.toast.markSentFailed'),
        })
      },
      onReceive: (po: PurchaseOrderDetailActionRecord) => {
        openPurchaseOrderDialogParam(navigate, po.id, ENTITY_ACTION_IDS.purchaseOrderReceive, location.pathname)
      },
      onQuickAdd: (po: PurchaseOrderDetailActionRecord) => {
        openPurchaseOrderDialogParam(navigate, po.id, ENTITY_ACTION_IDS.purchaseOrderQuickAdd, location.pathname)
      },
      onEdit: (po: PurchaseOrderDetailActionRecord) => {
        openPurchaseOrderDialogParam(navigate, po.id, ENTITY_ACTION_IDS.purchaseOrderEdit, location.pathname)
      },
      onDeleteOrder: async (orderId: string) => {
        try {
          await deletePurchaseOrder.mutateAsync(orderId)
          toast.success(tFinance('purchaseOrders.list.deleted'))
          if (location.pathname !== APP_ROUTE_PATHS.purchaseOrders) {
            navigate(APP_ROUTE_PATHS.purchaseOrders)
          }
        } catch (error: unknown) {
          toast.error(getErrorMessage(error, tFinance('purchaseOrders.list.deleteFailed')))
        }
      },
      onDeleteItem: async (orderId: string, itemId: string) => {
        try {
          await deletePOItem.mutateAsync({ orderId, itemId })
          toast.success(tFinance('purchaseOrders.detail.toast.itemDeleted'))
        } catch (error: unknown) {
          toast.error(getErrorMessage(error, tFinance('purchaseOrders.detail.toast.deleteItemFailed')))
        }
      },
    },
    vendor: {
      navigate,
      onDelete: async (vendorId: string) => {
        try {
          await deleteVendor.mutateAsync(vendorId)
          toast.success(tFinance('vendors.list.deleted'))
          if (location.pathname !== APP_ROUTE_PATHS.vendors) {
            navigate(APP_ROUTE_PATHS.vendors)
          }
        } catch (error: unknown) {
          toast.error(vendorDeleteErrorMessage(error, tFinance))
        }
      },
    },
    invoice: isDownloadingInvoice ? undefined : { ...invoice, navigate },
    vehicleStock: {
      navigate,
      startPrep,
      openCostDialog: () => navigate(buildActionDialogHref(location.pathname, ENTITY_ACTION_IDS.vehicleStockCostAdd, location.search), { replace: true }),
    },
  }
}
