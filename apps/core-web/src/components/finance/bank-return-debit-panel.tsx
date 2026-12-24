import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, EyeOff, Loader2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { formatCurrency, formatDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { BankReturnDebitState } from '@/pages/finance/useBankReturnDebit'

/** Marks a returned direct debit in the list and the detail header. */
export function ReturnDebitBadge() {
  const { t } = useTranslation('finance')
  return (
    <Badge variant="destructive" data-testid="bank-return-badge">
      {t('bankReconciliation.returnDebit.badge')}
    </Badge>
  )
}

function SuggestionList({ state, currency }: { state: BankReturnDebitState; currency: string }) {
  const { t } = useTranslation('finance')
  return (
    <ul className="space-y-2" role="listbox" aria-label={t('bankReconciliation.returnDebit.heading')}>
      {state.suggestions.map((item) => {
        const isSelected = item.transactionId === state.selectedId
        return (
          <li key={item.transactionId} role="presentation">
            <button
              type="button"
              role="option"
              aria-selected={isSelected}
              data-testid="bank-return-suggestion"
              data-action-exempt="ui-state"
              onClick={() => state.select(item.transactionId)}
              className={cn(
                'w-full rounded-md border p-3 text-left text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring max-sm:min-h-11',
                isSelected ? 'border-foreground bg-muted/60' : 'border-border bg-card hover:bg-muted/40',
              )}
            >
              <span className="flex items-baseline justify-between gap-2">
                <span className="truncate font-medium">{item.remitterName ?? formatDate(item.bookingDate)}</span>
                <span className="shrink-0 tabular-nums">{formatCurrency(Number(item.amount), currency)}</span>
              </span>
              <span className="mt-1 block text-xs text-muted-foreground">
                {formatDate(item.bookingDate)} ·{' '}
                {item.invoiceNumbers.length > 0
                  ? t('bankReconciliation.returnDebit.invoices', { numbers: item.invoiceNumbers.join(', ') })
                  : t('bankReconciliation.returnDebit.noInvoice')}
              </span>
              <span className="mt-1 flex flex-wrap gap-1">
                {item.reasons.map((reason) => (
                  <Badge key={reason} variant="secondary">
                    {t(`bankReconciliation.returnDebit.reason.${reason}`)}
                  </Badge>
                ))}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

function SuggestionBody({ state, currency }: { state: BankReturnDebitState; currency: string }) {
  const { t } = useTranslation(['finance', 'common'])
  if (state.isLoading) return <Skeleton className="h-16 w-full" aria-busy="true" />
  if (state.isError) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
        <span>{t('finance:bankReconciliation.returnDebit.loadFailed')}</span>
        <Button variant="outline" size="sm" className="max-sm:min-h-11" data-action-exempt="ui-state" onClick={state.retry}>
          {t('common:actions.retry')}
        </Button>
      </div>
    )
  }
  if (state.suggestions.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('finance:bankReconciliation.returnDebit.noMatch')}</p>
  }
  return <SuggestionList state={state} currency={currency} />
}

function ReturnDebitActions({
  state,
  isIgnoring,
  onIgnore,
}: {
  state: BankReturnDebitState
  isIgnoring: boolean
  onIgnore: () => void
}) {
  const { t } = useTranslation('finance')
  const reasonId = useId()
  const noPayment = state.suggestions.length === 0
  const reason = state.selectedId
    ? null
    : t(noPayment ? 'bankReconciliation.returnDebit.noPayment' : 'bankReconciliation.returnDebit.pickPayment')
  return (
    <div className="flex flex-col items-end gap-1 border-t border-border pt-4 lg:sticky lg:bottom-0 lg:mt-auto lg:bg-card lg:pb-4">
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="outline"
          className="max-sm:min-h-11"
          data-action-id={ENTITY_ACTION_IDS.bankTransactionIgnore}
          disabled={isIgnoring || state.isConfirming}
          onClick={onIgnore}
        >
          {isIgnoring ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <EyeOff className="mr-2 h-4 w-4" aria-hidden="true" />
          )}
          {isIgnoring ? t('bankReconciliation.actions.ignoring') : t('bankReconciliation.actions.ignore')}
        </Button>
        <Button
          className="max-sm:min-h-11"
          data-action-id={ENTITY_ACTION_IDS.bankTransactionConfirmReturn}
          disabled={!state.canConfirm}
          aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
          onClick={() => void state.confirm()}
        >
          {state.isConfirming ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Check className="mr-2 h-4 w-4" aria-hidden="true" />
          )}
          {state.isConfirming ? t('bankReconciliation.returnDebit.confirming') : t('bankReconciliation.returnDebit.confirm')}
        </Button>
      </div>
      <DisabledReason id={reasonId} reason={state.isLoading ? null : reason} />
    </div>
  )
}

/** Detail panel of an open return debit: the original payment is suggested, one click settles both. */
export function BankReturnDebitPanel({
  state,
  currency,
  canManage,
  isIgnoring,
  onIgnore,
}: {
  state: BankReturnDebitState
  /** The original payment always has the currency of the return debit. */
  currency: string
  canManage: boolean
  isIgnoring: boolean
  onIgnore: () => void
}) {
  const { t } = useTranslation('finance')
  return (
    <section className="space-y-3 lg:flex lg:grow lg:flex-col lg:gap-3 lg:space-y-0" data-testid="bank-return-panel">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium">{t('bankReconciliation.returnDebit.heading')}</h3>
        <InfoHint label={t('bankReconciliation.returnDebit.heading')}>{t('bankReconciliation.returnDebit.infoText')}</InfoHint>
      </div>
      <SuggestionBody state={state} currency={currency} />
      {canManage ? <ReturnDebitActions state={state} isIgnoring={isIgnoring} onIgnore={onIgnore} /> : null}
    </section>
  )
}
