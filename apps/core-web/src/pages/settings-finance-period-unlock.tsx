import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { useFiscalPeriodUnlockPreview, useUnlockFiscalPeriod, type FiscalPeriodUnlockPreview } from '@/api/useFiscalPeriodUnlock'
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
import { Checkbox } from '@/components/ui/checkbox'
import { DateField, guardDateSubmit } from '@/components/ui/date-field'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { ENTITY_ACTION_IDS as ids } from '@/features/actions/entity-action'
import { createFinancePeriodUnlockAction } from '@/features/actions/finance-period-unlock-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { useActionDialogParam } from '@/features/actions/use-action-dialog-param'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateShort } from '@/lib/format/display'
import {
  defaultNewLockDate,
  isEarlierDate,
  lastLockedMonth,
  latestNewLockDate,
  reopenedMonths,
  unlockBlockedKey,
  type UnlockDraft,
} from './settings-finance-period-unlock.helpers'

const day = (iso: string) => formatDateShort(iso, { timeZone: 'UTC' })
const REASON_ID = 'period-unlock-blocked'

function ExportWarning({ exports }: { exports: FiscalPeriodUnlockPreview['exports'] }) {
  const { t } = useTranslation('settings')
  if (exports.length === 0) return null
  return (
    <div role="alert" className="rounded-md border border-warning p-3 text-sm">
      <p className="font-medium">{t('finance.unlock.exported')}</p>
      <ul>
        {exports.map((run) => (
          <li key={run.id} className="tabular-nums">{`${day(run.dateFrom)} – ${day(run.dateTo)}`}</li>
        ))}
      </ul>
      <p>{t('finance.unlock.exportedHint')}</p>
    </div>
  )
}

function ReopenedMonths({ draft, currentLockDate }: { draft: UnlockDraft; currentLockDate: string }) {
  const { t, i18n } = useTranslation('settings')
  if (!isEarlierDate(draft, currentLockDate)) return null
  return (
    <p className="text-sm font-medium" aria-live="polite">
      {draft.removeLock
        ? t('finance.unlock.reopenedAll', { month: lastLockedMonth(currentLockDate, i18n.language) })
        : t('finance.unlock.reopened', { months: reopenedMonths(currentLockDate, draft.newLockDate, i18n.language) })}
    </p>
  )
}

type ExportCheck = ReturnType<typeof useFiscalPeriodUnlockPreview>

function exportCheckState(preview: ExportCheck): 'checking' | 'failed' | 'done' {
  if (preview.isError) return 'failed'
  // A cached answer may miss an export made a moment ago: wait for the fresh one.
  return !preview.data || preview.isFetching ? 'checking' : 'done'
}

function ExportCheckFailed({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation('settings')
  return (
    <div className="grid justify-items-start gap-2">
      <p role="alert" className="text-sm text-destructive">
        {t('finance.unlock.checkFailed')}
      </p>
      <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={onRetry}>
        {t('finance.unlock.retry')}
      </Button>
    </div>
  )
}

function ExportCheckResult({ preview }: { preview: ExportCheck }) {
  if (preview.isError) return <ExportCheckFailed onRetry={() => void preview.refetch()} />
  return <ExportWarning exports={preview.data?.exports ?? []} />
}

function UnlockForm({
  legalEntityId,
  currentLockDate,
  onDone,
}: {
  legalEntityId: string | undefined
  currentLockDate: string
  onDone: () => void
}) {
  const { t } = useTranslation(['settings', 'common'])
  const [draft, setDraft] = React.useState<UnlockDraft>(() => ({
    newLockDate: defaultNewLockDate(currentLockDate),
    removeLock: false,
    reason: '',
  }))
  const newLockDate = draft.removeLock ? null : draft.newLockDate
  const preview = useFiscalPeriodUnlockPreview(legalEntityId, newLockDate)
  const unlock = useUnlockFiscalPeriod(legalEntityId)
  const blockedKey = unlockBlockedKey(draft, currentLockDate, exportCheckState(preview))
  const blockedReason = blockedKey ? t(`finance.unlock.${blockedKey}`) : null

  const submit = async () => {
    if (blockedKey || unlock.isPending) return
    try {
      await unlock.mutateAsync({ new_lock_date: newLockDate, reason: draft.reason.trim() })
      toast.success(t('finance.unlock.success'))
      onDone()
    } catch (error) {
      toast.error(getErrorMessage(error, t('finance.unlock.failed')))
    }
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        // The dialog is a portal below the settings form: React would bubble the submit into "Speichern".
        event.stopPropagation()
        guardDateSubmit(() => void submit())(event)
      }}
      className="space-y-4"
    >
      <div className="grid gap-2">
        <Label htmlFor="unlock_date">{t('finance.unlock.newDate')}</Label>
        <DateField
          id="unlock_date"
          aria-label={t('finance.unlock.newDate')}
          required={!draft.removeLock}
          disabled={draft.removeLock}
          value={draft.newLockDate}
          maxDate={latestNewLockDate(currentLockDate)}
          onChange={(value) => setDraft((prev) => ({ ...prev, newLockDate: value }))}
        />
        <Label className="flex min-h-11 items-center gap-2 font-normal">
          <Checkbox
            checked={draft.removeLock}
            onCheckedChange={(checked) => setDraft((prev) => ({ ...prev, removeLock: checked === true }))}
          />
          {t('finance.unlock.removeLock')}
        </Label>
      </div>
      <ReopenedMonths draft={draft} currentLockDate={currentLockDate} />
      {isEarlierDate(draft, currentLockDate) ? <ExportCheckResult preview={preview} /> : null}
      <div className="grid gap-2">
        <Label htmlFor="unlock_reason">{t('finance.unlock.reason')}</Label>
        <Textarea
          id="unlock_reason"
          aria-required
          maxLength={500}
          value={draft.reason}
          onChange={(e) => setDraft((prev) => ({ ...prev, reason: e.target.value }))}
        />
      </div>
      <AlertDialogFooter className="sm:items-start">
        <AlertDialogCancel className="min-h-11">{t('common:actions.cancel')}</AlertDialogCancel>
        <div className="grid gap-1">
          <Button
            type="submit"
            className="min-h-11"
            disabled={blockedKey !== null || unlock.isPending}
            aria-describedby={blockedReason ? REASON_ID : undefined}
          >
            {unlock.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {t('finance.unlock.confirm')}
          </Button>
          <DisabledReason id={REASON_ID} reason={blockedReason} />
        </div>
      </AlertDialogFooter>
    </form>
  )
}

/** Mounted only while the dialog is open, so every opening starts with an empty reason. */
function UnlockBody({ legalEntityId, onDone }: { legalEntityId: string | undefined; onDone: () => void }) {
  const { t } = useTranslation(['settings', 'common'])
  // The current date as the server has it, independent of the edits in the settings form.
  const current = useFiscalPeriodUnlockPreview(legalEntityId, null)
  const lockDate = current.data?.currentLockDate

  if (lockDate) {
    return (
      <>
        <AlertDialogDescription className="tabular-nums">
          {t('finance.unlock.lockedUntil', { date: day(lockDate) })}
        </AlertDialogDescription>
        <UnlockForm legalEntityId={legalEntityId} currentLockDate={lockDate} onDone={onDone} />
      </>
    )
  }
  return (
    <>
      <AlertDialogDescription>
        {current.isError
          ? t('finance.unlock.loadFailed')
          : current.data
            ? t('finance.unlock.nothingLocked')
            : t('finance.unlock.loading')}
      </AlertDialogDescription>
      <AlertDialogFooter>
        {current.isError ? (
          <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={() => void current.refetch()}>
            {t('finance.unlock.retry')}
          </Button>
        ) : null}
        <AlertDialogCancel className="min-h-11">{t('common:actions.cancel')}</AlertDialogCancel>
      </AlertDialogFooter>
    </>
  )
}

/** AUT-2921: the lock date only moves back through this action, with a reason (ADR-0003). */
export function FinancePeriodUnlock({
  canEdit,
  legalEntityId,
  lockDate,
}: {
  canEdit: boolean
  /** Empty while there is no legal entity: the server then picks the one of the active site. */
  legalEntityId: string
  lockDate: string
}) {
  const { t } = useTranslation(['settings', 'common'])
  const access = useActionAccess()
  const { open, onOpenChange } = useActionDialogParam(ids.financePeriodUnlock)
  const action = createFinancePeriodUnlockAction(t)

  if (!canEdit || !action.isAllowed(access)) return null
  return (
    <>
      {lockDate ? (
        <RegistryActionButton
          action={action}
          record={{}}
          runContext={{ openUnlock: () => onOpenChange(true) }}
          access={access}
          className="min-h-11 w-fit"
        />
      ) : null}
      <AlertDialog open={open} onOpenChange={onOpenChange}>
        <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('finance.unlock.title')}</AlertDialogTitle>
          </AlertDialogHeader>
          <UnlockBody legalEntityId={legalEntityId || undefined} onDone={() => onOpenChange(false)} />
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
