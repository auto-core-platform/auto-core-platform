import { useTranslation } from 'react-i18next'

import type { ImportJob } from '@/api/imports'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { formatNumber } from '@/lib/format'

import { applyBlockReason, isApplyFinished, partialImportCount } from './import-apply-button'
import { isOpenItemSnapshotBlocked } from './import-wizard-logic'

type DataImportApplyButtonProps = {
  job: ImportJob
  dryRunStale: boolean
  applyEnabled: boolean
  isApplying: boolean
  sameCustomerCount: number
  onApply: () => void
}

function useApplyReason(props: DataImportApplyButtonProps): string | null {
  const { t } = useTranslation('settings')
  if (isOpenItemSnapshotBlocked(props.job)) return t('dataImport.dryRun.snapshotBlocked.reason')
  if (props.applyEnabled) return null
  return t(`dataImport.dryRun.applyBlocked.${applyBlockReason(props.job, props)}`)
}

/** The apply button of step 4: says how many rows go in, or why none can. */
export function DataImportApplyButton(props: DataImportApplyButtonProps) {
  const { t } = useTranslation('settings')
  const reason = useApplyReason(props)
  if (isApplyFinished(props.job)) return null
  const count = isOpenItemSnapshotBlocked(props.job)
    ? null
    : partialImportCount(props.job, props.sameCustomerCount)

  return (
    <div className="space-y-1">
      <Button
        type="button"
        className="max-sm:min-h-11"
        disabled={!props.applyEnabled}
        aria-describedby={disabledReasonDescribedBy('import-apply-reason', reason)}
        onClick={props.onApply}
      >
        {count === null
          ? t('dataImport.dryRun.applyImport')
          : t('dataImport.dryRun.importRows', {
              value: formatNumber(count),
              total: formatNumber(props.job.totals.rows),
            })}
      </Button>
      <DisabledReason id="import-apply-reason" reason={reason} />
    </div>
  )
}
