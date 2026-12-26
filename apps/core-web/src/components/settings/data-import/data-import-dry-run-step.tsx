import { useTranslation } from 'react-i18next'
import { AlertTriangle } from 'lucide-react'

import type { ImportJob, ImportJobRow, ImportJobRowsMeta } from '@/api/imports'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { formatNumber } from '@/lib/format'

import { DataImportDryRunRows } from './data-import-dry-run-rows'
import type { SameCustomerChoice } from './data-import-email-match'
import { DataImportOpenItemsComparison } from './data-import-open-items-comparison'
import { DataImportVehicleStockTotals } from './data-import-vehicle-stock-totals'
import { DataImportSkippedColumns } from './data-import-skipped-columns'
import {
  DataImportDryRunSupplierPanels,
  DataImportDryRunToolbar,
  DataImportDryRunTotalsBadges,
} from './data-import-dry-run-step-panels'
import { ImportBackgroundProgressAlert } from './import-background-progress-alert'
import type { ImportEntityTypeUi } from './import-field-labels'
import { DataImportLossAcceptance, type PriceLossAcceptance } from './data-import-loss-acceptance'
import { priceLossCount } from './import-price-loss'
import {
  hasPriceFilters,
  isDryRunExpired,
  isJobRowsPurged,
  isOpenItemSnapshotBlocked,
  type ImportRowFilter,
  type ImportWizardOptions,
} from './import-wizard-logic'

export type DataImportDryRunStepProps = {
  job: ImportJob
  entityType: ImportEntityTypeUi
  options: ImportWizardOptions
  onOptionsChange: (patch: Partial<ImportWizardOptions>) => void
  dryRunStale: boolean
  skippedColumns: string[]
  priceJumps: {
    acceptAll: boolean
    acceptedRowNumbers: number[]
    flaggedCount: number
    onAcceptAllChange: (checked: boolean) => void
    onToggleAcceptAll: () => void
    onToggleRow: (rowNo: number, accepted: boolean) => void
  }
  priceLosses: PriceLossAcceptance
  sameCustomer?: Pick<SameCustomerChoice, 'rowNumbers' | 'onChange'>
  errorThreshold: number
  onErrorThresholdChange: (value: number) => void
  rowFilter: ImportRowFilter
  onRowFilterChange: (filter: ImportRowFilter) => void
  rows: {
    items: ImportJobRow[]
    isLoading: boolean
    meta: ImportJobRowsMeta | undefined
    totalPages: number
    page: number
    onPageChange: (page: number) => void
  }
  thresholdPercent: number
  onDownloadErrorRows: () => void
  onEditMapping: () => void
  applyEnabled: boolean
  onApply: () => void
  onBackgroundCancelled?: () => void
  onReset?: () => void
}

/** Customer and vehicle imports record the written record on each row. */
function marksCreatedRows(status: ImportJob['status'], entityType: ImportEntityTypeUi): boolean {
  return status === 'FAILED' && (entityType === 'VEHICLE' || entityType === 'CUSTOMER')
}

function sameCustomerChoice(
  job: ImportJob,
  choice: DataImportDryRunStepProps['sameCustomer'],
): SameCustomerChoice | undefined {
  if (!choice) return undefined
  const options = (job.options ?? {}) as ImportWizardOptions
  return { ...choice, renames: options.update_existing === true && options.fill_empty_only !== true }
}

/** The preview no longer matches these choices until the dry run is run again. */
function hasSupplierOptionChanged(options: ImportWizardOptions, job: ImportJob): boolean {
  const planned = (job.options ?? {}) as ImportWizardOptions
  return (
    options.create_new_catalog_items !== Boolean(planned.create_new_catalog_items) ||
    Boolean(options.use_as_part_price) !== Boolean(planned.use_as_part_price) ||
    Boolean(options.confirm_unbranded_brand) !== Boolean(planned.confirm_unbranded_brand) ||
    Boolean(options.rrp_is_net) !== Boolean(planned.rrp_is_net)
  )
}

/** Wizard step 4: report of the dry-run with the validated rows of the file. */
export function DataImportDryRunStep(props: DataImportDryRunStepProps) {
  const { t } = useTranslation(['settings', 'common'])
  const job = props.job
  const isExpired = isDryRunExpired(job)
  const isPurged = isJobRowsPurged(job)
  const isExpiredOrPurged = isExpired || isPurged
  const snapshotBlocked = isOpenItemSnapshotBlocked(job)
  const applyReason = snapshotBlocked ? t('dataImport.dryRun.snapshotBlocked.reason') : null
  const supplierOptionChanged = hasSupplierOptionChanged(props.options, job)

  return (
    <section className="space-y-4" aria-labelledby="import-step-dryrun">
      <h2 id="import-step-dryrun" className="font-medium">
        {t('dataImport.dryRun.title')}
      </h2>

      <ImportBackgroundProgressAlert
        job={job}
        onCancelled={() => props.onBackgroundCancelled?.()}
        onResume={props.onApply}
      />

      {isExpired ? (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle as="h5">{t('dataImport.dryRun.expired.title')}</AlertTitle>
          <AlertDescription>{t('dataImport.dryRun.expired.description')}</AlertDescription>
        </Alert>
      ) : isPurged ? (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle as="h5">{t('dataImport.dryRun.purged.title')}</AlertTitle>
          <AlertDescription>{t('dataImport.dryRun.purged.description')}</AlertDescription>
        </Alert>
      ) : null}

      {props.dryRunStale ? (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle as="h5">{t('dataImport.dryRun.stale.title')}</AlertTitle>
          <AlertDescription>{t('dataImport.dryRun.stale.description')}</AlertDescription>
        </Alert>
      ) : null}

      <DataImportDryRunTotalsBadges job={job} />

      <DataImportOpenItemsComparison job={job} />

      <DataImportVehicleStockTotals job={job} />

      {snapshotBlocked ? (
        <Alert variant="destructive" data-testid="open-item-snapshot-blocked">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle as="h5">
            {t('dataImport.dryRun.snapshotBlocked.title', { count: job.totals.error })}
          </AlertTitle>
          <AlertDescription>{t('dataImport.dryRun.snapshotBlocked.nextStep')}</AlertDescription>
        </Alert>
      ) : null}

      <DataImportDryRunSupplierPanels
        entityType={props.entityType}
        job={job}
        options={props.options}
        onOptionsChange={props.onOptionsChange}
        supplierOptionChanged={supplierOptionChanged}
        priceJumps={props.priceJumps}
      />

      <DataImportLossAcceptance {...props.priceLosses} count={priceLossCount(job)} />

      <DataImportDryRunToolbar
        priceFilters={hasPriceFilters(props.entityType)}
        errorThreshold={props.errorThreshold}
        onErrorThresholdChange={props.onErrorThresholdChange}
        rowFilter={props.rowFilter}
        onRowFilterChange={props.onRowFilterChange}
        onDownloadErrorRows={props.onDownloadErrorRows}
      />

      {props.rows.meta ? (
        <p className="text-sm text-muted-foreground">
          {t('dataImport.dryRun.showing', {
            shown: formatNumber(props.rows.items.length),
            total: formatNumber(props.rows.meta.total),
            page: formatNumber(props.rows.meta.page),
            pages: formatNumber(props.rows.totalPages),
          })}
        </p>
      ) : null}

      <DataImportDryRunRows
        rows={props.rows.items}
        isLoading={props.rows.isLoading}
        entityType={props.entityType}
        thresholdPercent={props.thresholdPercent}
        acceptAllPriceJumps={props.priceJumps.acceptAll}
        acceptedRowNumbers={props.priceJumps.acceptedRowNumbers}
        onToggleRowAcceptance={props.priceJumps.onToggleRow}
        priceLosses={props.priceLosses}
        markCreated={marksCreatedRows(job.status, props.entityType)}
        sameCustomer={sameCustomerChoice(job, props.sameCustomer)}
      />

      {props.rows.totalPages > 1 ? (
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={props.rows.page <= 1 || props.rows.isLoading}
            onClick={() => props.rows.onPageChange(Math.max(1, props.rows.page - 1))}
          >
            {t('dataImport.dryRun.previousPage')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={props.rows.page >= props.rows.totalPages || props.rows.isLoading}
            onClick={() =>
              props.rows.onPageChange(Math.min(props.rows.totalPages, props.rows.page + 1))
            }
          >
            {t('dataImport.dryRun.nextPage')}
          </Button>
        </div>
      ) : null}

      <DataImportSkippedColumns columns={props.skippedColumns} />

      <div className="flex flex-wrap gap-2">
        {isExpiredOrPurged ? (
          props.onReset ? (
            <Button type="button" variant="outline" onClick={props.onReset}>
              {t('dataImport.dryRun.uploadAgain')}
            </Button>
          ) : null
        ) : (
          <>
            <Button type="button" variant="outline" onClick={props.onEditMapping}>
              {t('dataImport.dryRun.editMapping')}
            </Button>
            <div className="space-y-1">
              <Button
                type="button"
                disabled={!props.applyEnabled}
                aria-describedby={disabledReasonDescribedBy('import-apply-reason', applyReason)}
                onClick={props.onApply}
              >
                {t('dataImport.dryRun.applyImport')}
              </Button>
              <DisabledReason id="import-apply-reason" reason={applyReason} />
            </div>
          </>
        )}
      </div>
    </section>
  )
}
