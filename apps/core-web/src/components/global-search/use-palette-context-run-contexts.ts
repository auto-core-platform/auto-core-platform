import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'

import { useInvoicePdfActionContext } from '@/features/actions/invoice-actions'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { usePdfDownload } from '@/hooks/usePdfDownload'
import { useWorkOrderActionRunContext } from '@/features/actions/use-work-order-action-run-context'
import { useCustomerDeleteHandler } from '@/pages/customers/use-customer-delete-handler'
import { useSalesOrderDeleteHandler } from '@/pages/sales-orders/use-sales-order-delete-handler'

import type { PaletteContextTranslations } from './use-palette-context-translations'

export function usePaletteContextRunContexts({
  customers: tCustomers,
  vehicles: tVehicles,
  finance: tFinance,
  sales: tSales,
}: PaletteContextTranslations) {
  const navigate = useNavigate()
  const handleCustomerDelete = useCustomerDeleteHandler()
  const handleSalesOrderDelete = useSalesOrderDeleteHandler({
    onDeleted: () => navigate(APP_ROUTE_PATHS.salesOrders),
  })
  const workshop = useWorkOrderActionRunContext()
  const creditNotePdf = usePdfDownload()
  const { runContext: invoice, isLoading: isDownloadingInvoice } = useInvoicePdfActionContext()

  const customer = useMemo(
    () => ({ navigate, onDelete: handleCustomerDelete, t: tCustomers }),
    [handleCustomerDelete, navigate, tCustomers],
  )
  const vehicle = useMemo(() => ({ navigate, t: tVehicles }), [navigate, tVehicles])

  const navigateContext = useMemo(() => ({ navigate }), [navigate])
  const creditNote = useMemo(
    () => ({ t: tFinance, generateAndDownload: creditNotePdf.download }),
    [creditNotePdf.download, tFinance],
  )
  const salesOrder = useMemo(
    () => ({ navigate, onDelete: handleSalesOrderDelete, t: tSales }),
    [handleSalesOrderDelete, navigate, tSales],
  )

  return {
    workshop, customer, vehicle, estimate: navigateContext, tyreSet: navigateContext, creditNote, salesOrder,
    invoice: isDownloadingInvoice ? undefined : invoice,
  }
}
