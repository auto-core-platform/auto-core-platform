import { useTranslation } from 'react-i18next'

import { type ImportJob, useImportJob } from '@/api/imports'
import { getErrorMessage } from '@/lib/error-utils'
import { formatNumber } from '@/lib/format'

import { formatIssueMessage } from './import-issue-message'

/** The failed rows of a finished job, counted by reason. */
export function DataImportFailedReasons({ job }: { job: ImportJob }) {
  const { t } = useTranslation(['settings', 'common'])
  const ended = job.status === 'APPLIED' || job.status === 'FAILED'
  // The apply response does not group the rows, so the job is read once for it.
  const read = useImportJob(job.id, {
    enabled: ended && !job.failed_reasons && (job.totals.error > 0 || job.status === 'FAILED'),
    version: `${job.status}:${job.applied_at}:${job.totals.error}`,
  })
  const reasons = job.failed_reasons ?? read.data?.failed_reasons
  // A failed refetch keeps the reasons already shown.
  if (read.error && !reasons) {
    return (
      <p className="text-sm text-destructive">
        {getErrorMessage(read.error, t('common:apiErrors.dataImport.rowsLoadFailed'))}
      </p>
    )
  }
  if (!ended || !reasons?.length) return null

  return (
    <div className="space-y-1" data-testid="import-failed-reasons">
      <h3 className="text-sm font-medium">{t('dataImport.result.reasonsTitle')}</h3>
      <ul className="divide-y rounded-md border text-sm">
        {reasons.map((reason) => (
          <li key={`${reason.code}|${reason.field ?? ''}`} className="flex items-start justify-between gap-3 px-3 py-2">
            <span className="min-w-0 break-words">{formatIssueMessage(job.entity_type, reason, job.mapping)}</span>
            <span className="shrink-0 whitespace-nowrap text-muted-foreground tabular-nums">
              {t('dataImport.result.reasonRows', { count: reason.count, value: formatNumber(reason.count) })}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
