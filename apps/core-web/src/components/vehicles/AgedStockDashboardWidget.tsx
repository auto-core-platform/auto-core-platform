import { useTranslation } from 'react-i18next'
import { formatCurrency } from '@/lib/format'
import { useLazyNamespaceBundleReady } from '@/lib/i18n'
import { DashboardLinkCard } from '@/components/dashboard/DashboardLinkCard'
import { useVehicleStockAgeReport } from '@/api/vehicle-stock'
import { DashboardCardError } from '@/components/dashboard/DashboardCardError'
import { Skeleton } from '@/components/ui/skeleton'

function AgedStockDashboardWidgetContent() {
  const { t } = useTranslation('vehicles')
  const { data, isLoading, isError, refetch } = useVehicleStockAgeReport({ bucket: 'over_90', page: 1, limit: 1 }, { cardTimeout: true })

  return (
    <DashboardLinkCard to="/vehicle-stock/reports?bucket=over_90" title={t('dashboardWidgets.agedStockTitle')}>
      {isError ? (
        <DashboardCardError onRetry={() => void refetch()} />
      ) : (
        <>
          <div className="text-3xl font-bold">
            {isLoading ? <Skeleton className="h-9 w-12" /> : data?.summary.over_90_count ?? 0}
          </div>
          {isLoading ? (
            <Skeleton className="mt-2 h-4 w-32" />
          ) : (
            data?.summary.over_90_cost_basis != null && (
              <p className="mt-1 text-sm text-muted-foreground">
                {t('dashboardWidgets.agedStockCostBasis', { amount: formatCurrency(data.summary.over_90_cost_basis) })}
              </p>
            )
          )}
        </>
      )}
    </DashboardLinkCard>
  )
}

export function AgedStockDashboardWidget() {
  const { status: bundleStatus } = useLazyNamespaceBundleReady(['vehicles'])
  if (bundleStatus !== 'ready') {
    return null
  }
  return <AgedStockDashboardWidgetContent />
}
