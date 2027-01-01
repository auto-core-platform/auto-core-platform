import { useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { useMySites } from '@/api/sites'
import { useWarrantyClaimOverview } from '@/api/warranty-claim-overview'
import { workshopOrderDetailQueryOptions } from '@/api/workshop/orders'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTablePaginationHidden } from '@/components/data-table/data-table-pagination'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { OtherSiteClaimDialog } from '@/features/workshop/warranty-claims/OtherSiteClaimDialog'
import {
  OVERVIEW_FILTERS,
  overviewFilterStatuses,
  parseOverviewFilter,
  type OverviewFilter,
} from '@/features/workshop/warranty-claims/warranty-claim-overview-filter'
import { useOpenClaimRow, warrantyClaimHref } from '@/features/workshop/warranty-claims/use-open-claim-row'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { useSiteDay } from '@/hooks/use-site-day'
import { getErrorMessage } from '@/lib/error-utils'
import { scheduleDetailPrefetch } from '@/lib/intent-prefetch'
import { createWarrantyClaimOverviewColumns } from './warranty-claim-overview-columns'

const STATUS_PARAM = 'status'

/** AUT-4231: warranty and goodwill claims of all orders of the own sites, the next deadline first. */
export default function WarrantyClaimOverview() {
  const { t } = useTranslation('workshop')
  const [searchParams, setSearchParams] = useSearchParams()
  const filter = parseOverviewFilter(searchParams.get(STATUS_PARAM))
  const claims = useWarrantyClaimOverview(overviewFilterStatuses(filter))
  const sites = useMySites()
  const today = useSiteDay()
  const showSite = (sites.data?.length ?? 0) > 1
  const opener = useOpenClaimRow()
  const queryClient = useQueryClient()
  // The table's own page and sort state; the API already orders the rows and hands them over in blocks.
  const { queryParams: _queryParams, ...tableState } = useDataTableQuery({ defaultPageSize: 50 })
  const columns = useMemo(
    () => createWarrantyClaimOverviewColumns(t, { today, showSite }),
    [t, today, showSite],
  )
  const rows = useMemo(() => claims.data?.pages.flatMap((page) => page.data) ?? [], [claims.data])

  const showFilter = (next: OverviewFilter) =>
    setSearchParams(
      (previous) => {
        const params = new URLSearchParams(previous)
        if (next === 'open') params.delete(STATUS_PARAM)
        else params.set(STATUS_PARAM, next)
        return params
      },
      { replace: true },
    )
  const filterLabel = (value: OverviewFilter) =>
    value === 'open' ? t('warrantyOverview.filterOpen') : t(`warranty.statusFilter.${value}`)

  return (
    <>
      <PageHeader title={t('warrantyOverview.title')} />
      <div className="space-y-4">
        <div role="group" aria-label={t('warrantyClaimsPage.filterAria')} className="flex flex-wrap gap-1.5 sm:gap-2">
          {OVERVIEW_FILTERS.map((value) => (
            <Button
              key={value}
              size="sm"
              variant={filter === value ? 'default' : 'outline'}
              aria-pressed={filter === value}
              className="max-sm:min-h-11"
              data-action-exempt="ui-state"
              onClick={() => showFilter(value)}
            >
              {filterLabel(value)}
            </Button>
          ))}
        </div>
        {claims.isError ? (
          <Alert variant="destructive">
            <AlertDescription className="flex flex-wrap items-center gap-2">
              {getErrorMessage(claims.error, t('warrantyOverview.loadError'))}
              <Button
                variant="outline"
                size="sm"
                className="max-sm:min-h-11"
                data-action-exempt="ui-state"
                onClick={() => void claims.refetch()}
              >
                {t('warrantyOverview.retry')}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}
        <DataTablePaginationHidden>
          <DataTable
            columns={columns}
            data={rows}
            isLoading={claims.isLoading}
            hideSearch
            enableCsvExport={false}
            emptyState={claims.isError ? undefined : { message: t('warrantyOverview.empty') }}
            {...tableState}
            rowBehaviour={{
              // A claim of another site has no link: opening it asks to switch the site first.
              getRowHref: (row) => (row.isActiveSite ? warrantyClaimHref(row) : undefined),
              getRowAccessibleName: (row) => t('warrantyOverview.rowAria', { orderNumber: row.orderNumber }),
              onRowClick: opener.open,
              onRowPrefetch: (row) => {
                // The order of another site is not readable before the switch.
                if (row.isActiveSite) {
                  scheduleDetailPrefetch(queryClient, workshopOrderDetailQueryOptions(row.workshopOrderId))
                }
              },
            }}
          />
        </DataTablePaginationHidden>
        {claims.hasNextPage ? (
          <div className="flex justify-center">
            <Button
              variant="outline"
              className="max-sm:min-h-11"
              disabled={claims.isFetchingNextPage}
              data-action-exempt="ui-state"
              onClick={() => void claims.fetchNextPage()}
            >
              {t('warrantyOverview.loadMore')}
            </Button>
          </div>
        ) : null}
      </div>
      <OtherSiteClaimDialog
        row={opener.switchRow}
        pending={opener.pending}
        onCancel={opener.cancel}
        onConfirm={opener.confirm}
      />
    </>
  )
}
