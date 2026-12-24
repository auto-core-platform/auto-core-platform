import { useTranslation } from 'react-i18next'
import { Download, Loader2, Play } from 'lucide-react'
import { OverlapDialogChanges } from '@/components/settings/accounting-export-changes'
import { AccountingExportPreviewCard } from '@/components/settings/accounting-export-preview-card'
import { exportTargetLabel, RZL_PROFILE_CODE } from '@/components/settings/accounting-export-target-label'
import { RzlDraftFormatNotice } from '@/components/settings/rzl-draft-format-notice'
import { SettingsTabLoadingState } from '@/components/settings/settings-tab-shared'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatIsoDateOnly } from '@/lib/format'
import type { AccountingExportScope } from './accounting-export-links'
import { useCanOpenExportProfile } from './accounting-export-readiness-actions'
import { useAccountingExportRun } from './useAccountingExportRun'

const REASON_ID = 'accounting-export-run-reason'
// Entity and period are data, not helper copy, so no DialogDescription (compact copy, AUT-1036).
const SCOPE_ID = 'accounting-export-run-scope'

type ExportRun = ReturnType<typeof useAccountingExportRun>

function useRunBlockText({ preview, needsOverlapAck }: ExportRun): string | null {
  const { t } = useTranslation('settings')
  if (!preview) return null
  if (!preview.canGenerate) return t('accountingExport.generateReason.blocked')
  return needsOverlapAck ? t('accountingExport.generateReason.overlap') : null
}

function RunPreview({ run, scope, onClose }: { run: ExportRun; scope: AccountingExportScope; onClose: () => void }) {
  const { t } = useTranslation(['settings', 'common'])
  const canOpenProfile = useCanOpenExportProfile()
  const { preview, error } = run

  if (error) {
    return (
      <div role="alert" className="space-y-2 text-sm text-destructive">
        <p>{error}</p>
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          data-action-exempt="ui-state"
          onClick={run.loadPreview}
        >
          {t('common:actions.retry')}
        </Button>
      </div>
    )
  }
  if (!preview) {
    return (
      <SettingsTabLoadingState className="py-8" />
    )
  }
  return (
    <div className="min-w-0 space-y-3">
      {preview.profileCode === RZL_PROFILE_CODE ? <RzlDraftFormatNotice testId="rzl-draft-format-notice-export" /> : null}
      <AccountingExportPreviewCard
        preview={preview}
        scope={scope}
        exportSystem={exportTargetLabel(preview.profileCode, t)}
        acknowledgeOverlap={run.acknowledgeOverlap}
        onAcknowledgeOverlapChange={run.setAcknowledgeOverlap}
        settingsPath={APP_ROUTE_PATHS.settings}
        onShowInReadiness={onClose}
        hideProfile={!canOpenProfile}
        profilePath={`${APP_ROUTE_PATHS.settings}/finance?subtab=accounting-export&legalEntityId=${encodeURIComponent(scope.legalEntityId)}`}
      />
      {preview.overlaps.length > 0 ? <OverlapDialogChanges preview={preview} /> : null}
    </div>
  )
}

function RunFooter({ run }: { run: ExportRun }) {
  const { t } = useTranslation('settings')
  const reason = useRunBlockText(run)

  if (run.created) {
    return (
      <DialogFooter>
        <Button type="button" className="min-h-11" disabled={run.isDownloading} onClick={run.download}>
          <Download className="mr-2 h-4 w-4" />
          {t('accountingExport.actions.download')}
        </Button>
      </DialogFooter>
    )
  }
  return (
    <DialogFooter>
      <div className="flex flex-col gap-1">
        <Button
          type="button"
          className="min-h-11"
          disabled={!run.preview || Boolean(reason) || run.isGenerating}
          aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
          onClick={run.generate}
        >
          {run.isGenerating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Play className="mr-2 h-4 w-4" />}
          {t('accountingExport.actions.generate')}
        </Button>
        <DisabledReason id={REASON_ID} reason={reason} />
      </div>
    </DialogFooter>
  )
}

/** Preview, confirmation and download of one export, without leaving the readiness page. */
export function AccountingExportRunDialog({
  scope,
  entityName,
  onClose,
}: {
  scope: AccountingExportScope
  entityName?: string
  onClose: () => void
}) {
  const { t } = useTranslation('finance')
  const run = useAccountingExportRun(scope)

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent aria-describedby={SCOPE_ID} className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t('actions.createExport')}</DialogTitle>
          <p id={SCOPE_ID} className="text-sm text-muted-foreground">
            {entityName ? `${entityName} · ` : null}
            {t('accountingExportReadiness.runPeriod', {
              from: formatIsoDateOnly(scope.dateFrom),
              to: formatIsoDateOnly(scope.dateTo),
            })}
          </p>
        </DialogHeader>
        <RunPreview run={run} scope={scope} onClose={onClose} />
        <RunFooter run={run} />
      </DialogContent>
    </Dialog>
  )
}
