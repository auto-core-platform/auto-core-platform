import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { AlertTriangle, CheckCircle2 } from 'lucide-react'

import type { ImportJob } from '@/api/imports'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { formatNumber } from '@/lib/format'

import { DataImportCustomFieldCounts } from './data-import-dry-run-step-panels'
import { DataImportFailedReasons } from './data-import-failed-reasons'
import { translateImportJobFailure } from './import-job-failure'

export type DataImportResultStepProps = {
  job: ImportJob
  auditLogHref: string
}

/** What an aborted apply already wrote, and the undo hint when the history offers it. */
function DataImportWrittenCounts({ job }: { job: ImportJob }) {
  const { t } = useTranslation('settings')
  const written = job.written
  if (!written || written.create + written.update === 0) return null
  return (
    <p className="text-sm text-muted-foreground" data-testid="import-failed-written">
      {t('dataImport.result.written', {
        created: formatNumber(written.create),
        updated: formatNumber(written.update),
      })}
      {job.undoable ? ` ${t('dataImport.result.writtenUndoHint')}` : null}
    </p>
  )
}

/** Wizard step 5: summary of the applied import with a link to the audit log. */
export function DataImportResultStep(props: DataImportResultStepProps) {
  const { t } = useTranslation(['settings', 'common'])
  const finished = props.job.status === 'APPLIED'
  const failed = props.job.status === 'FAILED'
  const title = finished
    ? t('dataImport.result.title')
    : failed
      ? t('dataImport.result.failed')
      : t('dataImport.result.running')

  return (
    <section className="space-y-3" aria-labelledby="import-step-result">
      <h2 id="import-step-result" className="font-medium flex items-center gap-2">
        {finished ? <CheckCircle2 className="h-5 w-5 text-success" /> : null}
        {title}
      </h2>
      {failed ? (
        <>
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription>
              {translateImportJobFailure(
                props.job,
                t('dataImport.result.failedReasonFallback'),
              )}
            </AlertDescription>
          </Alert>
          <DataImportWrittenCounts job={props.job} />
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {t('dataImport.result.summary', {
              status: props.job.status,
              created: formatNumber(props.job.totals.create),
              updated: formatNumber(props.job.totals.update),
              skipped: formatNumber(props.job.totals.skip),
              errors: formatNumber(props.job.totals.error),
            })}
          </p>
          <DataImportCustomFieldCounts job={props.job} />
        </>
      )}
      <DataImportFailedReasons job={props.job} />
      <Link to={props.auditLogHref} className="text-sm text-primary underline underline-offset-4">
        {t('dataImport.result.auditLink')}
      </Link>
    </section>
  )
}
