import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useBankFollowUp, useMarkBankFollowUpHandled } from '@/api/useBankAccounting'
import type { BankTransactionItem } from '@/api/useBankReconciliation'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { InfoHint } from '@/components/ui/info-hint'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { getErrorMessage, getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatIsoDateOnly } from '@/lib/format'

export const FOLLOW_UP_NOTE_MAX_LENGTH = 240

function HandledDialog({
  target,
  onClose,
}: {
  target: BankTransactionItem | null
  onClose: () => void
}) {
  const { t } = useTranslation(['finance', 'common'])
  const [note, setNote] = useState('')
  const mark = useMarkBankFollowUpHandled()
  const trimmed = note.trim()

  const submit = async () => {
    if (!target || !trimmed) return
    try {
      await mark.mutateAsync({ transactionId: target.id, note: trimmed })
      toast.success(t('finance:bankReconciliation.accounting.handledDone'))
      setNote('')
      onClose()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('finance:bankReconciliation.accounting.handledFailed')))
    }
  }

  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('finance:bankReconciliation.accounting.handledTitle')}</DialogTitle>
        </DialogHeader>
        <Textarea
          value={note}
          maxLength={FOLLOW_UP_NOTE_MAX_LENGTH}
          aria-label={t('finance:bankReconciliation.accounting.noteLabel')}
          placeholder={t('finance:bankReconciliation.accounting.notePlaceholder')}
          onChange={(event) => setNote(event.target.value)}
        />
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            type="button"
            className="min-h-11 sm:min-h-9"
            disabled={!trimmed || mark.isPending}
            onClick={() => void submit()}
          >
            {t('finance:bankReconciliation.accounting.handledConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function FollowUpRow({ tx, onHandle }: { tx: BankTransactionItem; onHandle: () => void }) {
  const { t } = useTranslation('finance')
  return (
    <li className="space-y-2 rounded-md border p-3 text-sm" data-testid="bank-follow-up-row">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <p className="min-w-0 truncate font-medium">{tx.remitter_name ?? t('bankReconciliation.unknownRemitter')}</p>
        <p className="tabular-nums">{formatCurrency(Number(tx.amount), tx.currency)}</p>
      </div>
      <p className="truncate text-muted-foreground">
        {formatIsoDateOnly(tx.booking_date)} · {tx.bank_ref}
      </p>
      <p className="font-medium text-warning">
        {t('bankReconciliation.accounting.remainder', { amount: formatCurrency(Number(tx.unallocated_amount), tx.currency) })}
      </p>
      <Button variant="outline" size="sm" className="min-h-11 sm:min-h-9" onClick={onHandle}>
        {t('bankReconciliation.accounting.handled')}
      </Button>
    </li>
  )
}

/** Transfers with an open remainder that accounting still has to settle. */
export function BankFollowUpSection({ open }: { open: boolean }) {
  const { t } = useTranslation('finance')
  const followUp = useBankFollowUp(open)
  const [target, setTarget] = useState<BankTransactionItem | null>(null)
  const items = followUp.data?.pages.flatMap((page) => page.data) ?? []
  return (
    <div className="space-y-3" data-testid="bank-follow-up">
      <div className="flex items-center gap-2">
        <h2 className="text-base font-semibold">{t('bankReconciliation.accounting.followUpHeading')}</h2>
        <InfoHint label={t('bankReconciliation.accounting.followUpHintLabel')}>
          {t('bankReconciliation.accounting.followUpHint')}
        </InfoHint>
      </div>
      {followUp.isLoading ? <Skeleton className="h-16 w-full" /> : null}
      {followUp.isError ? (
        <Alert variant="destructive">
          {getPermissionAwareErrorMessage(followUp.error, t('bankReconciliation.accounting.loadFailed'))}
        </Alert>
      ) : null}
      {followUp.isSuccess && items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('bankReconciliation.accounting.followUpEmpty')}</p>
      ) : null}
      <ul className="space-y-2">
        {items.map((tx) => (
          <FollowUpRow key={tx.id} tx={tx} onHandle={() => setTarget(tx)} />
        ))}
      </ul>
      {followUp.hasNextPage ? (
        <Button
          variant="outline"
          className="min-h-11 w-full sm:min-h-9"
          disabled={followUp.isFetchingNextPage}
          onClick={() => void followUp.fetchNextPage()}
        >
          {t('bankReconciliation.accounting.loadMore')}
        </Button>
      ) : null}
      <HandledDialog key={target?.id ?? 'none'} target={target} onClose={() => setTarget(null)} />
    </div>
  )
}
