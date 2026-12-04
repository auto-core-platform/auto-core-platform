import { useLocation, useNavigate } from 'react-router-dom'
import { useCustomerNoteActionMutations } from '@/features/actions/customer-note-actions'
import { useVehiclePartyEnd } from '@/features/actions/customer-vehicle-page-actions'

import { useInvoicePdfActionContext } from '@/features/actions/invoice-actions'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { usePdfDownload } from '@/hooks/usePdfDownload'
import { useWorkOrderActionRunContext } from '@/features/actions/use-work-order-action-run-context'
import { useStartVehicleStockPrep } from '@/features/actions/vehicle-stock-actions'
import { useCustomerDeleteHandler } from '@/pages/customers/use-customer-delete-handler'
import { useSalesOrderDeleteHandler } from '@/pages/sales-orders/use-sales-order-delete-handler'

import type { PaletteContextTranslations } from './use-palette-context-translations'

export function usePaletteContextRunContexts(
  { customers: tCustomers, vehicles: tVehicles, finance: tFinance, sales: tSales, vehicleStock: tVehicleStock }: PaletteContextTranslations,
  vehicleId: string,
  customerId: string,
) {
  const navigate = useNavigate()
  const location = useLocation()
  const { onEnd: onEndParty } = useVehiclePartyEnd(vehicleId)
  const notes = useCustomerNoteActionMutations(customerId)
  const handleCustomerDelete = useCustomerDeleteHandler()
  const handleSalesOrderDelete = useSalesOrderDeleteHandler({
    onDeleted: () => navigate(APP_ROUTE_PATHS.salesOrders),
  })
  const workshop = useWorkOrderActionRunContext()
  const creditNotePdf = usePdfDownload()
  const { runContext: invoice, isLoading: isDownloadingInvoice } = useInvoicePdfActionContext()
  const startPrep = useStartVehicleStockPrep(tVehicleStock)

  return {
    customer: { navigate, location, onDelete: handleCustomerDelete, t: tCustomers, notes },
    vehicle: { navigate, location, pathname: location.pathname, onEndParty, t: tVehicles },
    workshop,
    estimate: { navigate },
    tyreSet: { navigate },
    creditNote: { t: tFinance, generateAndDownload: creditNotePdf.download },
    salesOrder: { navigate, onDelete: handleSalesOrderDelete, t: tSales },
    invoice: isDownloadingInvoice ? undefined : invoice,
    vehicleStock: { navigate, startPrep },
  }
}
