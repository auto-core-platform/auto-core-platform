import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { getErrorMessage } from '@/lib/error-utils'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { useReadinessColumns } from './accounting-export-readiness-columns'
import { ReadinessFilters } from './accounting-export-readiness-parts'
import { ReadinessResults } from './accounting-export-readiness-results'
import { LegalEntitiesLoadError, NoLegalEntities } from '@/components/finance/accounting-export-readiness-states'
import { useAccountingExportReadinessState } from './useAccountingExportReadinessState'

export default function AccountingExportReadinessPage() {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])

  const state = useAccountingExportReadinessState()
  const columns = useReadinessColumns()
  const { readiness, resetToFirstPage } = state

  return (
    <>
      <div className={PAGE_HEADER_ROW}>
        <div className="min-w-0 max-sm:w-full">
          <h1 className="text-2xl font-semibold tracking-tight">
            {t('accountingExportReadiness.title')}
          </h1>
        </div>
        <Button variant="outline" asChild>
          <Link to={`${APP_ROUTE_PATHS.settings}/finance?subtab=accounting-export`}>
            {t('actions.openSettings')}
          </Link>
        </Button>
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
            reason={state.reason}
            documentKind={state.documentKind}
            onEntityChange={(id) => {
              state.setSelectedEntityId(id)
              resetToFirstPage()
            }}
            onPeriodChange={(patch) => {
              state.setPeriod((current) => ({ ...current, ...patch }))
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
            state.isLoadingLegalEntities ? null : <NoLegalEntities />
          ) : readiness.error ? (
            <Alert variant="destructive" className="mb-6">
              <AlertDescription>
                {getErrorMessage(readiness.error, t('apiErrors.accounting.readinessLoadFailed', { ns: 'common' }))}
              </AlertDescription>
            </Alert>
          ) : (
            <ReadinessResults state={state} columns={columns} />
          )}
        </>
      )}
    </>
  )
}
