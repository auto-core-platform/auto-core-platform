import { useEffect } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { slugifyFileNamePart } from '@/components/data-table/data-table-csv'
import { DataTable } from '@/components/data-table/DataTable'
import { fetchAllAccountingExportReadinessRows } from '@/api/useAccountingExportReadiness'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { getErrorMessage } from '@/lib/error-utils'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { AccountingExportCreateAction } from './AccountingExportCreateAction'
import { useReadinessColumns } from './accounting-export-readiness-columns'
import {
  ReadinessFilters,
  ReadinessNotices,
  ReadinessSummary,
  ReasonChips,
} from './accounting-export-readiness-parts'
import { LegalEntitiesLoadError, NoLegalEntities } from '@/components/finance/accounting-export-readiness-states'
import { useAccountingExportReadinessState } from './useAccountingExportReadinessState'

export default function AccountingExportReadinessPage() {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])

  const state = useAccountingExportReadinessState()
  const columns = useReadinessColumns(state.legalEntityId)
  const navigate = useNavigate()
  const { readiness, resetToFirstPage, filters } = state
  const response = readiness.data
  const exportAllRows = filters ? (cap: number) => fetchAllAccountingExportReadinessRows(filters, cap) : undefined

  const exportScope = {
    legalEntityId: state.legalEntityId,
    dateFrom: state.period.dateFrom,
    dateTo: state.period.dateTo,
  }

  const entityName = state.legalEntities.find((entity) => entity.id === state.legalEntityId)?.name
  const csvFileName = [
    'exportbereitschaft',
    slugifyFileNamePart(entityName),
    state.period.dateFrom,
    state.period.dateTo,
  ]
    .filter(Boolean)
    .join('_')

  return (
    <>
      <div className={PAGE_HEADER_ROW}>
        <div className="min-w-0 max-sm:w-full">
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">
              {t('accountingExportReadiness.title')}
            </h1>
            <InfoHint label={t('accountingExportReadiness.pageHintLabel')}>
              {t('accountingExportReadiness.pageHint')}
            </InfoHint>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 max-sm:w-full">
          <AccountingExportCreateAction response={response} scope={exportScope} disabled={state.periodReversed} />
          <Button variant="outline" asChild className="min-h-11">
            <Link to={`${APP_ROUTE_PATHS.settings}/finance?subtab=accounting-export`}>
              {t('actions.openSettings')}
            </Link>
          </Button>
        </div>
      </div>

      {state.legalEntitiesError ? (
        <LegalEntitiesLoadError
          error={state.legalEntitiesError}
          onRetry={() => void state.refetchLegalEntities()}
        />
      ) : (
        <>
          <ReadinessFilters
            legalEntities={state.legalEntities}
            legalEntityId={state.legalEntityId}
            period={state.period}
            fiscalYearStartMonth={state.fiscalYearStartMonth}
            reason={state.reason}
            documentKind={state.documentKind}
            periodReversed={state.periodReversed}
            onEntityChange={(id) => {
              state.setSelectedEntityId(id)
              resetToFirstPage()
            }}
            onPeriodChange={(patch) => {
              state.changePeriod(patch)
              resetToFirstPage()
            }}
            onReasonChange={(next) => {
              state.setReason(next)
              resetToFirstPage()
            }}
            onDocumentKindChange={(next) => {
              state.setDocumentKind(next)
              resetToFirstPage()
            }}
          />

          {!state.legalEntityId ? (
            <NoLegalEntities loading={state.isLoadingLegalEntities} />
          ) : readiness.error ? (
            <Alert variant="destructive" className="mb-6">
              <AlertDescription>
                {getErrorMessage(readiness.error, t('apiErrors.accounting.readinessLoadFailed', { ns: 'common' }))}
              </AlertDescription>
            </Alert>
          ) : (
            <>
              <ReadinessSummary response={response} />
              <ReasonChips
                reasons={response?.summary.reasons ?? []}
                selectedReason={state.reason}
                onToggle={(next) => {
                  state.setReason(next)
                  resetToFirstPage()
                }}
              />
              <ReadinessNotices response={response} />

              <DataTable
                columns={columns}
                data={response?.data ?? []}
                pageCount={response?.meta.pageCount ?? 1}
                isLoading={readiness.isLoading}
                exportAllRows={exportAllRows}
                csvFileName={`${csvFileName}.csv`}
                searchPlaceholder={t('accountingExportReadiness.searchPlaceholder')}
                emptyStateMessage={t('accountingExportReadiness.emptyState')}
                rowBehaviour={{ onRowClick: (row) => navigate(row.href) }}
                {...state.tableState}
                setPagination={state.setPagination}
                setGlobalFilter={state.changeSearch}
              />
            </>
          )}
        </>
      )}
    </>
  )
}
