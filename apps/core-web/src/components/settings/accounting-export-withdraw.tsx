import * as React from 'react'
import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useActionAccess } from '@/features/actions/use-action-access'
import {
  type AccountingExportDetailDto,
  useWithdrawAccountingExport,
  type WithdrawAccountingExportDto,
} from '@/api/useAccountingExports'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { createAccountingExportWithdrawAction } from '@/features/actions/accounting-export-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'

type Reason = WithdrawAccountingExportDto['reason']

const REASONS: Reason[] = ['NOT_IMPORTED', 'DELETED_AT_TAX_ADVISER']
const REASON_ID = 'export-withdraw-reason-missing'
const RECORD = {}

/** "Taken back on … by … : reason", for a run that no longer counts. */
export function WithdrawnNotice({ run }: { run: AccountingExportDetailDto }) {
  const { t } = useTranslation('settings')
  if (!run.withdrawnAt) return null
  const reason = REASONS.find((value) => value === run.withdrawnReason)
  return (
    <div className="rounded-md border p-3" data-testid="accounting-export-withdrawn">
      <p className="font-medium">
        {t('accountingExport.withdraw.notice', {
          at: formatDateTime(run.withdrawnAt),
          name: run.withdrawnByName ?? '—',
        })}
      </p>
      {reason ? <p>{t(`accountingExport.withdraw.reasons.${reason}`)}</p> : null}
    </div>
  )
}

/** Mounted only while the dialog is open, so every opening starts without a reason. */
function WithdrawForm({ runId, onDone }: { runId: string; onDone: () => void }) {
  const { t } = useTranslation(['settings', 'common'])
  const [reason, setReason] = React.useState<Reason | ''>('')
  const withdraw = useWithdrawAccountingExport(runId)
  const missing = reason ? null : t('accountingExport.withdraw.reasonMissing')

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!reason || withdraw.isPending) return
    try {
      await withdraw.mutateAsync({ reason })
      toast.success(t('accountingExport.withdraw.success'))
      onDone()
    } catch (error) {
      toast.error(getErrorMessage(error, t('accountingExport.withdraw.failed')))
    }
  }

  return (
    <form noValidate onSubmit={(event) => void submit(event)} className="space-y-4">
      <div className="grid gap-2">
        <Label htmlFor="export-withdraw-reason" className={REQUIRED_LABEL_CLASS}>
          {t('accountingExport.withdraw.reason')}
        </Label>
        <Select value={reason} onValueChange={(value) => setReason(value as Reason)}>
          <SelectTrigger id="export-withdraw-reason" className="min-h-11" aria-required>
            <SelectValue placeholder={t('accountingExport.withdraw.reasonPlaceholder')} />
          </SelectTrigger>
          <SelectContent>
            {REASONS.map((value) => (
              <SelectItem key={value} value={value} className="min-h-11">
                {t(`accountingExport.withdraw.reasons.${value}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <AlertDialogFooter className="sm:items-start">
        <AlertDialogCancel className="min-h-11">{t('common:actions.cancel')}</AlertDialogCancel>
        <div className="grid gap-1">
          <Button
            type="submit"
            variant="destructive"
            className="min-h-11"
            disabled={!reason || withdraw.isPending}
            aria-describedby={disabledReasonDescribedBy(REASON_ID, missing)}
          >
            {withdraw.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {t('accountingExport.withdraw.confirm')}
          </Button>
          <DisabledReason id={REASON_ID} reason={missing} />
        </div>
      </AlertDialogFooter>
    </form>
  )
}

/** AUT-4672: releases everything of one run; the run and its file stay. */
export function ExportRunWithdraw({ run }: { run: AccountingExportDetailDto }) {
  const { t } = useTranslation('settings')
  const access = useActionAccess()
  const [open, setOpen] = React.useState(false)
  const action = React.useMemo(() => createAccountingExportWithdrawAction(t), [t])
  const context = React.useMemo(() => ({ openWithdraw: () => setOpen(true) }), [])
  const definitions = React.useMemo(() => (run.withdrawnAt ? [] : [action]), [action, run.withdrawnAt])
  usePublishPageActions(definitions, RECORD, context, access)

  if (run.withdrawnAt || !action.isAllowed(access)) return null
  return (
    <>
      <RegistryActionButton
        action={action}
        record={RECORD}
        runContext={context}
        access={access}
        className="min-h-11 w-full"
      />
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
          <AlertDialogHeader>
            <div className="flex items-center gap-1.5">
              <AlertDialogTitle>{t('accountingExport.withdraw.title')}</AlertDialogTitle>
              <InfoHint label={t('accountingExport.withdraw.infoAria')}>
                {t('accountingExport.withdraw.info')}
              </InfoHint>
            </div>
            <AlertDialogDescription className="sr-only">{t('accountingExport.withdraw.title')}</AlertDialogDescription>
          </AlertDialogHeader>
          <WithdrawForm runId={run.id} onDone={() => setOpen(false)} />
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
