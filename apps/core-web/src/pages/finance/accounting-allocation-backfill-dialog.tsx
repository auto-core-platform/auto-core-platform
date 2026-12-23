import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  useBackfillAllocations,
  useMissingAllocations,
  type MissingAllocations,
} from '@/api/useAccountingAllocationBackfill'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { getErrorMessage } from '@/lib/error-utils'

/** Same format as the revenue accounts of the export profile. */
const ACCOUNT_PATTERN = /^\d{1,9}$/
const REASON_ID = 'allocation-backfill-reason'

export type BackfillTarget = { id: string; number: string | null }

export function AccountingAllocationBackfillDialog({
  target,
  onClose,
}: {
  target: BackfillTarget | null
  onClose: () => void
}) {
  const { t } = useTranslation('finance')
  return (
    <Dialog open={target !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto" aria-describedby={undefined}>
        <DialogHeader>
          <div className="flex items-center gap-2 pr-8">
            <DialogTitle>
              {t('accountingExportReadiness.missingAccount.title', { number: target?.number ?? '' })}
            </DialogTitle>
            <InfoHint label={t('accountingExportReadiness.missingAccount.hintLabel')}>
              {t('accountingExportReadiness.missingAccount.invoiceUnchanged')}
            </InfoHint>
          </div>
        </DialogHeader>
        {target ? <BackfillBody invoiceId={target.id} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function BackfillBody({ invoiceId, onClose }: { invoiceId: string; onClose: () => void }) {
  const { t } = useTranslation('finance')
  const missing = useMissingAllocations(invoiceId)

  if (missing.error) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{getErrorMessage(missing.error)}</AlertDescription>
      </Alert>
    )
  }
  if (!missing.data) return <p role="status" className="text-sm">{t('accountingExportReadiness.missingAccount.loading')}</p>
  if (missing.data.lines.length === 0) {
    return <p className="text-sm">{t('accountingExportReadiness.missingAccount.none')}</p>
  }
  return <BackfillForm invoiceId={invoiceId} missing={missing.data} onClose={onClose} />
}

function BackfillForm({
  invoiceId,
  missing,
  onClose,
}: {
  invoiceId: string
  missing: MissingAllocations
  onClose: () => void
}) {
  const { t } = useTranslation('finance')
  const backfill = useBackfillAllocations(invoiceId)
  const [accounts, setAccounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(missing.lines.map((line) => [line.itemId, line.suggestedRevenueAccount ?? ''])),
  )
  const lines = missing.lines.map((line) => ({ itemId: line.itemId, revenueAccount: (accounts[line.itemId] ?? '').trim() }))
  const reason = !missing.debtorAccountConfigured
    ? t('accountingExportReadiness.missingAccount.debtorMissing')
    : lines.every((line) => ACCOUNT_PATTERN.test(line.revenueAccount))
      ? null
      : t('accountingExportReadiness.missingAccount.accountRequired')

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (reason || backfill.isPending) return
    backfill.mutate(lines, {
      onSuccess: () => {
        toast.success(t('accountingExportReadiness.missingAccount.saved'))
        onClose()
      },
    })
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {missing.lines.map((line) => (
        <div key={line.itemId} className="space-y-1.5">
          <p className="break-words text-sm font-medium">
            {t('accountingExportReadiness.missingAccount.position', {
              number: line.lineNumber,
              description: line.description,
            })}
          </p>
          <Label htmlFor={`backfill-${line.itemId}`} className={REQUIRED_LABEL_CLASS}>
            {t('accountingExportReadiness.missingAccount.account')}
          </Label>
          <Input
            id={`backfill-${line.itemId}`}
            className="min-h-11"
            inputMode="numeric"
            maxLength={9}
            aria-required="true"
            value={accounts[line.itemId] ?? ''}
            onChange={(event) => setAccounts((current) => ({ ...current, [line.itemId]: event.target.value }))}
          />
          <p className="text-xs text-muted-foreground">
            {line.suggestedRevenueAccount
              ? t('accountingExportReadiness.missingAccount.suggestion', { account: line.suggestedRevenueAccount })
              : t('accountingExportReadiness.missingAccount.noSuggestion')}
          </p>
        </div>
      ))}
      {backfill.error ? (
        <Alert variant="destructive">
          <AlertDescription>{getErrorMessage(backfill.error)}</AlertDescription>
        </Alert>
      ) : null}
      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={onClose}>
          {t('actions.cancel', { ns: 'common' })}
        </Button>
        <div className="flex flex-col gap-1">
          <Button
            type="submit"
            className="min-h-11"
            data-action-id={ENTITY_ACTION_IDS.accountingExportReadinessBackfillAccount}
            disabled={reason !== null || backfill.isPending}
            aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
          >
            {t('accountingExportReadiness.missingAccount.action')}
          </Button>
          <DisabledReason id={REASON_ID} reason={reason} />
        </div>
      </DialogFooter>
    </form>
  )
}
