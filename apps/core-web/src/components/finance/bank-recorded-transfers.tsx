import { useTranslation } from 'react-i18next'
import { Link2, Loader2 } from 'lucide-react'
import type { BankRecordedTransfer } from '@/api/useBankReconciliation'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { formatCurrency, formatDate } from '@/lib/format'

function RecordedTransferRow({
  transfer,
  disabled,
  isLinking,
  onLink,
}: {
  transfer: BankRecordedTransfer
  disabled: boolean
  isLinking: boolean
  onLink: (transfer: BankRecordedTransfer) => void
}) {
  const { t } = useTranslation('finance')
  return (
    <li
      className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
      data-recorded-transfer={transfer.invoiceNumber}
    >
      <span className="min-w-0 break-words">
        {t('bankReconciliation.recorded.line', {
          date: transfer.transferDate ? formatDate(transfer.transferDate) : '–',
          number: transfer.invoiceNumber,
          amount: formatCurrency(Number(transfer.amount)),
        })}
      </span>
      <Button
        className="max-sm:h-auto max-sm:min-h-11 max-sm:whitespace-normal max-sm:text-left"
        data-action-id={ENTITY_ACTION_IDS.bankTransactionLink}
        disabled={disabled}
        onClick={() => onLink(transfer)}
      >
        {isLinking ? (
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        ) : (
          <Link2 className="mr-2 h-4 w-4" aria-hidden="true" />
        )}
        {isLinking ? t('bankReconciliation.recorded.linking') : t('bankReconciliation.recorded.link')}
      </Button>
    </li>
  )
}

/** Transfers recorded by hand on the named invoice with the same amount: the first suggestion (AUT-2913). */
export function RecordedTransfersSuggestion({
  transfers,
  isBusy,
  isLinking,
  onLink,
}: {
  transfers: readonly BankRecordedTransfer[]
  isBusy: boolean
  isLinking: boolean
  onLink: (transfer: BankRecordedTransfer) => void
}) {
  const { t } = useTranslation('finance')
  if (transfers.length === 0) return null
  return (
    <section
      className="space-y-2 rounded-md border border-primary/40 bg-primary/5 p-3 text-sm text-foreground"
      data-recorded-transfers
    >
      <div className="flex items-center gap-1">
        <h2 className="font-semibold">{t('bankReconciliation.recorded.heading')}</h2>
        <InfoHint label={t('bankReconciliation.recorded.heading')}>
          <p>{t('bankReconciliation.recorded.noDoubleBooking')}</p>
        </InfoHint>
      </div>
      <ul className="space-y-2">
        {transfers.map((transfer) => (
          <RecordedTransferRow
            key={transfer.paymentId}
            transfer={transfer}
            disabled={isBusy || isLinking}
            isLinking={isLinking}
            onLink={onLink}
          />
        ))}
      </ul>
    </section>
  )
}

/** A second payment of the same amount on an invoice with a recorded transfer needs a deliberate yes. */
export function DuplicateRecordedTransferDialog({
  open,
  isConfirming,
  onOpenChange,
  onConfirm,
}: {
  open: boolean
  isConfirming: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}) {
  const { t } = useTranslation(['finance', 'common'])
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('finance:bankReconciliation.recorded.duplicateTitle')}</AlertDialogTitle>
          <AlertDialogDescription>{t('finance:bankReconciliation.recorded.duplicateMessage')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="max-sm:min-h-11" disabled={isConfirming}>
            {t('finance:bankReconciliation.recorded.duplicateCancel')}
          </AlertDialogCancel>
          <AlertDialogAction
            className="max-sm:min-h-11"
            disabled={isConfirming}
            onClick={(event) => {
              event.preventDefault()
              onConfirm()
            }}
          >
            {isConfirming ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {t('finance:bankReconciliation.recorded.duplicateConfirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
