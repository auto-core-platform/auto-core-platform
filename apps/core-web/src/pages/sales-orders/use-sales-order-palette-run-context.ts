import { useNavigate } from 'react-router-dom'
import type { TFunction } from 'i18next'

import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { useSalesOrderDeleteHandler } from './use-sales-order-delete-handler'
import { useSalesOrderAdvanceStatusHandler } from './use-sales-order-advance-status-handler'
import { useSalesOrderReleasePicksHandler } from './use-sales-order-release-picks-handler'

/** Run context of the sales order record actions in Cmd+K. */
export function useSalesOrderPaletteRunContext(t: TFunction<'sales'>) {
  const navigate = useNavigate()
  const onDelete = useSalesOrderDeleteHandler({ onDeleted: () => navigate(APP_ROUTE_PATHS.salesOrders) })
  const onReleasePicks = useSalesOrderReleasePicksHandler()
  const onAdvanceStatus = useSalesOrderAdvanceStatusHandler()
  return { navigate, onDelete, onReleasePicks, onAdvanceStatus, t }
}
