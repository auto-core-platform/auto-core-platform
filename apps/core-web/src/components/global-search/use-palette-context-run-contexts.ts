import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router-dom'
import { useCustomerNoteActionMutations } from '@/features/actions/customer-note-actions'
import { useVehiclePartyEnd } from '@/features/actions/customer-vehicle-page-actions'

import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { usePdfDownload } from '@/hooks/usePdfDownload'
import { useWorkOrderActionRunContext } from '@/features/actions/use-work-order-action-run-context'
import { useCustomerDeleteHandler } from '@/pages/customers/use-customer-delete-handler'
import { useSalesOrderDeleteHandler } from '@/pages/sales-orders/use-sales-order-delete-handler'

export function usePaletteContextRunContexts(vehicleId: string, customerId: string) {
  const { t: tCustomers } = useTranslation('customers')
  const { t: tVehicles } = useTranslation('vehicles')
  const { t: tFinance } = useTranslation('finance')
  const { t: tSales } = useTranslation('sales')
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

  return {
    customer: { navigate, location, onDelete: handleCustomerDelete, t: tCustomers, notes },
    vehicle: { navigate, location, pathname: location.pathname, onEndParty, t: tVehicles },
    workshop,
    estimate: { navigate },
    tyreSet: { navigate },
    creditNote: { t: tFinance, generateAndDownload: creditNotePdf.download },
    salesOrder: { navigate, onDelete: handleSalesOrderDelete, t: tSales },
  }
}
