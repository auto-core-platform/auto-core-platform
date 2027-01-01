import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, Search, X } from 'lucide-react'
import type { BankCandidate } from '@/api/useBankReconciliation'
import { BankInvoiceFacts, BankInvoiceLink } from './bank-invoice-facts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { PurchaseBillHoldMark } from '@/features/purchase-bills/hold/PurchaseBillHoldMark'
import type { BankManualMatch } from '@/pages/finance/useBankManualMatch'
import { formatCurrency } from '@/lib/format'
import { cn } from '@/lib/utils'

export const BANK_CANDIDATE_SEARCH_ATTR = 'data-bank-candidate-search'

function CandidateRow({
  candidate,
  isPicked,
  isBill,
  onChoose,
}: {
  candidate: BankCandidate
  isPicked: boolean
  isBill: boolean
  onChoose: () => void
}) {
  const { t } = useTranslation('finance')
  const numberId = `${useId()}-number`
  const buttonId = `${numberId}-pick`
  return (
    // The button's ::after covers the whole row, so a click anywhere but the invoice link picks it.
    <div
      data-candidate-row
      className={cn(
        'relative flex w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-md border p-3 text-sm transition-colors duration-150 has-[button:focus-visible]:ring-1 has-[button:focus-visible]:ring-ring',
        isPicked ? 'border-foreground bg-muted/60' : 'border-border bg-card hover:bg-muted/40',
      )}
    >
      <BankInvoiceLink id={numberId} invoiceId={candidate.invoiceId} invoiceNumber={candidate.invoiceNumber} isBill={isBill} />
      <button
        type="button"
        id={buttonId}
        aria-labelledby={`${numberId} ${buttonId}`}
        data-candidate-id={candidate.invoiceId}
        aria-pressed={isPicked}
        onClick={onChoose}
        className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2 text-left after:absolute after:inset-0 max-sm:min-h-11 max-sm:basis-full focus-visible:outline-none"
      >
        <BankInvoiceFacts invoice={candidate} />
        <PurchaseBillHoldMark hold={candidate.hold} />
        <span className="tabular-nums text-muted-foreground">
          {t('bankReconciliation.outstandingLabel', {
            amount: formatCurrency(Number(candidate.outstandingAmount)),
          })}
        </span>
      </button>
    </div>
  )
}

function ManualResults({ manual, isBill }: { manual: BankManualMatch; isBill: boolean }) {
  const { t } = useTranslation('finance')
  const { candidatesQuery, hasTerm } = manual
  if (!hasTerm) return null
  if (candidatesQuery.isError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {t('bankReconciliation.manual.searchFailed')}
      </p>
    )
  }
  if (candidatesQuery.isLoading) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground" aria-busy="true">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        {t('bankReconciliation.manual.searching')}
      </p>
    )
  }
  const candidates = candidatesQuery.data?.data ?? []
  if (candidates.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('bankReconciliation.manual.noResults')}</p>
  }
  return (
    <div className="space-y-2">
      {candidates.map((candidate) => (
        <CandidateRow
          key={candidate.invoiceId}
          candidate={candidate}
          isPicked={manual.pick?.invoiceId === candidate.invoiceId}
          isBill={isBill}
          onChoose={() => manual.choose(candidate)}
        />
      ))}
    </div>
  )
}

function ManualAmountField({
  manual,
  disabled,
  onSubmit,
}: {
  manual: BankManualMatch
  disabled: boolean
  onSubmit: () => void
}) {
  const { t } = useTranslation('finance')
  const { pick, error } = manual
  if (!pick) return null
  const errorId = 'bank-manual-amount-error'
  return (
    <div className="space-y-1.5 rounded-md border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-foreground">
          {t('bankReconciliation.manual.selected', { number: pick.invoiceNumber })}
        </span>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 max-sm:h-11 max-sm:w-11"
          aria-label={t('bankReconciliation.manual.clear')}
          onClick={manual.clear}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      <label htmlFor="bank-manual-amount" className="block text-xs text-muted-foreground">
        {t('bankReconciliation.manual.amountLabel')}
      </label>
      <Input
        id="bank-manual-amount"
        inputMode="decimal"
        autoComplete="off"
        className="tabular-nums"
        value={manual.amount}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        disabled={disabled}
        onChange={(event) => manual.setAmount(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !error) {
            event.preventDefault()
            onSubmit()
          }
        }}
      />
      {error ? (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          {error === 'tooHigh'
            ? t('bankReconciliation.manual.amountTooHigh', {
                max: formatCurrency(Number(pick.suggestedAmount)),
              })
            : t('bankReconciliation.manual.amountInvalid')}
        </p>
      ) : null}
      {pick.holdNoteRequired ? (
        <div className="space-y-1.5">
          <PurchaseBillHoldMark hold={pick.hold} />
          <Label htmlFor="bank-manual-hold-note" className={cn('block', REQUIRED_LABEL_CLASS)}>
            {t('purchaseBills.hold.bankNote')}
          </Label>
          <Input
            id="bank-manual-hold-note"
            className="max-sm:min-h-11"
            maxLength={500}
            aria-required="true"
            value={manual.holdNote}
            disabled={disabled}
            onChange={(event) => manual.setHoldNote(event.target.value)}
          />
        </div>
      ) : null}
    </div>
  )
}

export function ManualMatchSection({
  manual,
  isBill,
  disabled,
  onSubmit,
}: {
  isBill: boolean
  manual: BankManualMatch
  disabled: boolean
  onSubmit: () => void
}) {
  const { t } = useTranslation('finance')
  return (
    <div className="space-y-2">
      <h2 className="text-sm font-semibold text-foreground">
        {t('bankReconciliation.manual.heading')}
      </h2>
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          {...{ [BANK_CANDIDATE_SEARCH_ATTR]: true }}
          type="search"
          autoComplete="off"
          className="pl-9"
          aria-label={t('bankReconciliation.manual.searchLabel')}
          placeholder={t('bankReconciliation.manual.placeholder')}
          value={manual.query}
          onChange={(event) => manual.setQuery(event.target.value)}
        />
      </div>
      <ManualResults manual={manual} isBill={isBill} />
      <ManualAmountField manual={manual} disabled={disabled} onSubmit={onSubmit} />
    </div>
  )
}
