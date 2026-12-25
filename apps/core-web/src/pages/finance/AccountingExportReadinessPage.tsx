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
import { AccountingAllocationBackfillDialog } from './accounting-allocation-backfill-dialog'
import { AccountingExportNotExported } from '@/components/finance/accounting-export-not-exported'
import { AccountingExportDraftNotice } from '@/components/finance/accounting-export-draft-notice'
import { AccountingExportCreateAction } from './AccountingExportCreateAction'
import { useCanOpenExportProfile } from './accounting-export-readiness-actions'
import { CreditorAccountDialog, useCreditorAccountDialog } from './accounting-export-creditor-account'
import { useReadinessColumns } from './accounting-export-readiness-columns'
import {
  ReadinessFilters,
  ReadinessNotices,
  ReadinessSummary,
  ReasonChips,
} from './accounting-export-readiness-parts'
import { LegalEntitiesLoadError, NoLegalEntities } from '@/components/finance/accounting-export-readiness-states'
import { useReadinessEmptyState } from './accounting-export-readiness-empty'
import { useAccountingExportReadinessState } from './useAccountingExportReadinessState'
import { useAllocationBackfillTarget } from './use-allocation-backfill-target'

export default function AccountingExportReadinessPage() {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])

  const state = useAccountingExportReadinessState()
  const { resetToFirstPage } = state
  const response = state.readiness.data

  const entityName = state.legalEntities.find((entity) => entity.id === state.legalEntityId)?.name

  const exportScope = {
    legalEntityId: state.legalEntityId,
    dateFrom: state.period.dateFrom,
    dateTo: state.period.dateTo,
  }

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
        <div className="flex flex-wrap items-start gap-2 max-sm:w-full">
          <AccountingExportCreateAction response={response} scope={exportScope} entityName={entityName} periodReversed={state.periodReversed} />
          <ExportProfileLink />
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
            exportStatus={state.exportStatus}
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
            onExportStatusChange={(next) => {
              state.setExportStatus(next)
              resetToFirstPage()
            }}
          />

          {!state.legalEntityId ? (
            <NoLegalEntities loading={state.isLoadingLegalEntities} />
          ) : (
            <ReadinessResults state={state} />
          )}
        </>
      )}
    </>
  )
}

function ExportProfileLink() {
  const { t } = useTranslation('finance')
  if (!useCanOpenExportProfile()) return null
  return (
    <Button variant="link" asChild className="min-h-11">
      <Link to={`${APP_ROUTE_PATHS.settings}/finance?subtab=accounting-export`}>{t('actions.exportProfile')}</Link>
    </Button>
  )
}

function ReadinessResults({ state }: { state: ReturnType<typeof useAccountingExportReadinessState> }) {
  const { t } = useTranslation('finance')
  const navigate = useNavigate()
  const { readiness, resetToFirstPage, filters } = state
  const backfill = useAllocationBackfillTarget(readiness.data)
  const creditorDialog = useCreditorAccountDialog(readiness.data?.data)
  const columns = useReadinessColumns(state.legalEntityId, backfill.open, creditorDialog.open)
  const csvFileName = readinessCsvFileName(
    state.legalEntities.find((entity) => entity.id === state.legalEntityId)?.name,
    state.period,
  )
  const response = readiness.data
  const exportAllRows = exportAllRowsFor(filters)
  const { emptyState, resetAction } = useReadinessEmptyState(state, isLoadedEmpty(readiness))

  if (readiness.error) return <ReadinessLoadError error={readiness.error} />

  return (
    <>
      <ReadinessSummary
        response={response}
        selectedStatus={state.status}
        onStatusToggle={(next) => {
          state.showStatus(next)
          if (next && state.tableState.globalFilter) state.changeSearch('')
          resetToFirstPage()
        }}
      />
      <ReasonChips
        reasons={response?.summary.reasons ?? []}
        selectedReason={state.reason}
        onToggle={(next) => {
          state.setReason(next)
          resetToFirstPage()
        }}
      />
      <ReadinessNotices response={response} />
      <AccountingExportDraftNotice legalEntityId={state.legalEntityId} {...state.period} className="mb-6" />

      <DataTable
        columns={columns}
        data={response?.data ?? []}
        pageCount={response?.meta.pageCount ?? 1}
        isLoading={readiness.isLoading}
        exportAllRows={exportAllRows}
        csvFileName={`${csvFileName}.csv`}
        searchPlaceholder={t('accountingExportReadiness.searchPlaceholder')}
        emptyStateMessage={t('accountingExportReadiness.emptyState')}
        emptyState={emptyState}
        rowBehaviour={{ onRowClick: (row) => navigate(row.href) }}
        {...state.tableState}
        setPagination={state.setPagination}
        setGlobalFilter={state.changeSearch}
      />
      {resetAction}
      {filters ? (
        <AccountingExportNotExported legalEntityId={filters.legalEntityId} dateFrom={filters.dateFrom} dateTo={filters.dateTo} />
      ) : null}
      <AccountingAllocationBackfillDialog target={backfill.target} onClose={backfill.close} />
      {creditorDialog.vendor ? (
        <CreditorAccountDialog
          key={creditorDialog.vendor.id}
          vendor={creditorDialog.vendor}
          onClose={creditorDialog.close}
          onSaved={resetToFirstPage}
        />
      ) : null}
    </>
  )
}

function readinessCsvFileName(entityName: string | undefined, period: { dateFrom: string; dateTo: string }) {
  return ['exportbereitschaft', slugifyFileNamePart(entityName), period.dateFrom, period.dateTo].filter(Boolean).join('_')
}

function ReadinessLoadError({ error }: { error: unknown }) {
  const { t } = useTranslation('finance')
  return (
    <Alert variant="destructive" className="mb-6">
      <AlertDescription>
        {getErrorMessage(error, t('apiErrors.accounting.readinessLoadFailed', { ns: 'common' }))}
      </AlertDescription>
    </Alert>
  )
}

function exportAllRowsFor(filters: ReturnType<typeof useAccountingExportReadinessState>['filters']) {
  return filters ? (cap: number) => fetchAllAccountingExportReadinessRows(filters, cap) : undefined
}

function isLoadedEmpty(readiness: ReturnType<typeof useAccountingExportReadinessState>['readiness']) {
  return !readiness.isLoading && (readiness.data?.data.length ?? 0) === 0
}
