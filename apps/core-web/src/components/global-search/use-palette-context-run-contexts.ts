import { useLocation, useNavigate } from 'react-router-dom'
import { useVendorPaletteRunContext } from './use-vendor-palette-run-context'
import { usePurchaseOrderPaletteRunContext } from './use-purchase-order-palette-run-context'
import { useCustomerNoteActionMutations } from '@/features/actions/customer-note-actions'
import { useVehiclePartyEnd } from '@/features/actions/customer-vehicle-page-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { buildActionDialogHref } from '@/features/actions/use-action-dialog-param'
import { useInvoicePdfActionContext } from '@/features/actions/invoice-actions'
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
  const vendor = useVendorPaletteRunContext(tFinance)
  const purchaseOrder = usePurchaseOrderPaletteRunContext(tFinance)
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
    purchaseOrder,
    vendor,
    invoice: isDownloadingInvoice ? undefined : { ...invoice, navigate },
    vehicleStock: {
      navigate,
      startPrep,
      openCostDialog: () => navigate(buildActionDialogHref(location.pathname, ENTITY_ACTION_IDS.vehicleStockCostAdd, location.search), { replace: true }),
    },
  }
}
