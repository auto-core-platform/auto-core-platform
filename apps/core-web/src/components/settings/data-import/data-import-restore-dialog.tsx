import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  useOpenItemRestorePreview,
  useRestoreOpenItemSnapshot,
  type OpenItemRestorePreview,
} from '@/api/import-snapshot-restore'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Skeleton } from '@/components/ui/skeleton'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateShort, formatNumber } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'

const REASON_ID = 'restore-snapshot-reason'

type Snapshot = NonNullable<OpenItemRestorePreview['previous']>

function SnapshotCard({ title, snapshot, testId }: { title: string; snapshot: Snapshot; testId: string }) {
  const { t } = useTranslation('settings')
  const rows = [
    [t('dataImport.restore.asOf'), formatDateShort(snapshot.as_of)],
    [t('dataImport.restore.count'), formatNumber(snapshot.count)],
    [t('dataImport.restore.sum'), formatCurrency(snapshot.remaining_amount, 'EUR')],
  ]
  return (
    <section className="rounded-md border border-border bg-card p-3" data-testid={testId}>
      <h3 className="mb-1 text-sm font-medium">{title}</h3>
      <dl className="space-y-0.5 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-2">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

function RestoreBody({ preview }: { preview: OpenItemRestorePreview }) {
  const { t } = useTranslation('settings')
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1">
        <h3 className="text-sm font-medium">{preview.legal_entity_name}</h3>
        <InfoHint label={t('dataImport.restore.hintLabel')}>{t('dataImport.restore.keepsRows')}</InfoHint>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <SnapshotCard title={t('dataImport.restore.current')} snapshot={preview.current} testId="restore-current" />
        {preview.previous ? (
          <SnapshotCard title={t('dataImport.restore.previous')} snapshot={preview.previous} testId="restore-previous" />
        ) : null}
      </div>
    </div>
  )
}

/** Confirmation that names both open item snapshots before the previous one becomes current again. */
export function DataImportRestoreDialog({ jobId, onClose }: { jobId: string | null; onClose: () => void }) {
  const { t } = useTranslation('settings')
  const preview = useOpenItemRestorePreview(jobId)
  const restore = useRestoreOpenItemSnapshot()
  const previous = preview.data?.previous
  const reason = preview.data && !previous ? t('dataImport.restore.noPrevious') : null

  const confirm = () => {
    if (!jobId || !previous) return
    restore.mutate(
      { jobId, previousRunId: previous.run_id },
      {
        onSuccess: () => {
          toast.success(t('dataImport.restore.done'))
          onClose()
        },
        onError: (error) => toast.error(getErrorMessage(error, t('dataImport.restore.failed'))),
      },
    )
  }

  return (
    <Dialog open={Boolean(jobId)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby={undefined} fullScreenOnPhone className="max-h-[85vh] max-w-lg overflow-y-auto p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle>{t('dataImport.restore.title')}</DialogTitle>
        </DialogHeader>

        {preview.isError ? (
          <Alert variant="destructive">
            <AlertDescription>
              {getErrorMessage(preview.error, t('dataImport.restore.loadFailed'))}
            </AlertDescription>
          </Alert>
        ) : preview.data ? (
          <RestoreBody preview={preview.data} />
        ) : (
          <Skeleton className="h-24 rounded-md" />
        )}

        <DialogFooter className="gap-2 sm:items-start">
          <Button variant="outline" className="min-h-11" onClick={onClose}>
            {t('dataImport.restore.cancel')}
          </Button>
          <div className="flex flex-col gap-1">
            <Button
              className="min-h-11"
              disabled={!previous || restore.isPending}
              aria-describedby={reason ? REASON_ID : undefined}
              onClick={confirm}
              data-testid="restore-submit-button"
            >
              {t('dataImport.restore.submit')}
            </Button>
            <DisabledReason id={REASON_ID} reason={reason} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
