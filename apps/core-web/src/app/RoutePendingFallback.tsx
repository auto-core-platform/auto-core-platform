import { useTranslation } from 'react-i18next'
import { PageLoader } from '@/components/ui/PageLoader'
import { Skeleton } from '@/components/ui/skeleton'
import { CardSkeleton, DetailSkeleton, TableSkeleton } from '@/components/ui/skeleton-presets'
import { Table, TableBody } from '@/components/ui/table'
import {
  APP_ROUTE_PATHS,
  MECHANIC_ROUTE_PATHS,
  matchKnownAppRoutePattern,
} from '@/lib/app-route-paths'
import { isMainListRoutePath } from './route-chunk-prefetch'

function PageHeaderSkeleton() {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="space-y-2">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-4 w-64" />
      </div>
      <Skeleton className="h-9 w-32" />
    </div>
  )
}

function ListRouteSkeleton() {
  return (
    <div className="space-y-6">
      <PageHeaderSkeleton />
      <div className="space-y-4">
        <Skeleton className="h-9 w-full max-w-sm" />
        <div className="rounded-md border border-border">
          <Table aria-busy="true">
            <TableBody>
              <TableSkeleton rows={5} cols={4} delayMs={0} />
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  )
}

function PlannerRouteSkeleton() {
  const { t } = useTranslation('common')
  return (
    <div role="status" aria-busy="true" className="space-y-6">
      <span className="sr-only">{t('shell.loading')}</span>
      <PageHeaderSkeleton />
      <div className="space-y-3">
        <Skeleton className="h-10 w-full" />
        <CardSkeleton lines={4} />
      </div>
    </div>
  )
}

function BoardRouteSkeleton() {
  const { t } = useTranslation('common')
  return (
    <div role="status" aria-busy="true" className="space-y-6">
      <span className="sr-only">{t('shell.loading')}</span>
      <PageHeaderSkeleton />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <CardSkeleton key={index} lines={4} />
        ))}
      </div>
    </div>
  )
}

const LIST_SKELETON_ROUTE_PATHS = new Set<string>([
  APP_ROUTE_PATHS.workshopOrders,
  APP_ROUTE_PATHS.vehicles,
  APP_ROUTE_PATHS.workshopEstimates,
  APP_ROUTE_PATHS.workshopWarrantyClaims,
  APP_ROUTE_PATHS.tyreStorage,
  APP_ROUTE_PATHS.purchaseOrders,
  APP_ROUTE_PATHS.salesInvoices,
  APP_ROUTE_PATHS.customers,
  APP_ROUTE_PATHS.inventory,
  APP_ROUTE_PATHS.salesOrders,
  APP_ROUTE_PATHS.purchaseBills,
  APP_ROUTE_PATHS.vendors,
  APP_ROUTE_PATHS.stockTransfers,
  APP_ROUTE_PATHS.inventoryCounts,
  APP_ROUTE_PATHS.vehicleStock,
])

const DETAIL_SKELETON_ROUTE_PATTERNS = new Set<string>([
  APP_ROUTE_PATHS.inventoryLedger,
  APP_ROUTE_PATHS.customerDetail,
  APP_ROUTE_PATHS.vehicleDetail,
  APP_ROUTE_PATHS.vehicleStockPurchaseDetail,
  APP_ROUTE_PATHS.vehicleStockSaleDetail,
  APP_ROUTE_PATHS.vehicleStockListing,
  APP_ROUTE_PATHS.vehicleStockDetail,
  APP_ROUTE_PATHS.salesOrderDetail,
  APP_ROUTE_PATHS.vendorDetail,
  APP_ROUTE_PATHS.purchaseOrderDetail,
  APP_ROUTE_PATHS.stockTransferDetail,
  APP_ROUTE_PATHS.inventoryCountDetail,
  APP_ROUTE_PATHS.purchaseBillDetail,
  APP_ROUTE_PATHS.salesInvoiceCollective,
  APP_ROUTE_PATHS.salesInvoiceEdit,
  APP_ROUTE_PATHS.salesInvoiceDetail,
  APP_ROUTE_PATHS.creditNoteDetail,
  APP_ROUTE_PATHS.workshopOrderDetail,
  APP_ROUTE_PATHS.workshopOrderCheckIn,
  APP_ROUTE_PATHS.workshopOrderWarrantyClaims,
  APP_ROUTE_PATHS.tyreStorageDetail,
  MECHANIC_ROUTE_PATHS.taskDetail,
])

function normalizePathname(pathname: string): string {
  const withoutHash = pathname.split('#', 1)[0] ?? ''
  return withoutHash.split('?', 1)[0] ?? ''
}

/**
 * Immediate route-pending skeleton for list, detail, planner, and board routes while a lazy chunk
 * or locale bundle is still loading, reusing the existing AUT-879 R2 skeleton primitives.
 */
export function RoutePendingFallback({ pathname }: { pathname: string }) {
  const normalized = normalizePathname(pathname)
  if (normalized === APP_ROUTE_PATHS.workshopPlanner) {
    return <PlannerRouteSkeleton />
  }
  if (normalized === APP_ROUTE_PATHS.workshopBoard) {
    return <BoardRouteSkeleton />
  }
  if (isMainListRoutePath(normalized) || LIST_SKELETON_ROUTE_PATHS.has(normalized)) {
    return <ListRouteSkeleton />
  }
  const matchedPattern = matchKnownAppRoutePattern(normalized)
  if (matchedPattern && DETAIL_SKELETON_ROUTE_PATTERNS.has(matchedPattern)) {
    return <DetailSkeleton />
  }
  return <PageLoader />
}
