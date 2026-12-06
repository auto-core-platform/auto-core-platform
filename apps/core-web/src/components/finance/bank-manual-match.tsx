import { useTranslation } from 'react-i18next'
import { Loader2, Search, X } from 'lucide-react'
import type { BankCandidate } from '@/api/useBankReconciliation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { BankManualMatch } from '@/pages/finance/useBankManualMatch'
import { formatCurrency } from '@/lib/format'
import { cn } from '@/lib/utils'

export const BANK_CANDIDATE_SEARCH_ATTR = 'data-bank-candidate-search'

function CandidateRow({
  candidate,
  isPicked,
  onChoose,
}: {
  candidate: BankCandidate
  isPicked: boolean
  onChoose: () => void
}) {
  const { t } = useTranslation('finance')
  return (
    <button
      type="button"
      data-candidate-id={candidate.invoiceId}
      aria-pressed={isPicked}
      onClick={onChoose}
      className={cn(
        'flex w-full flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-left text-sm transition-colors duration-150 max-sm:min-h-11 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
        isPicked ? 'border-foreground bg-muted/60' : 'border-border bg-card hover:bg-muted/40',
      )}
    >
      <span className="min-w-0">
        <span className="font-semibold text-foreground">{candidate.invoiceNumber}</span>
        {candidate.customerName ? (
          <span className="ml-2 text-muted-foreground">{candidate.customerName}</span>
        ) : null}
      </span>
      <span className="tabular-nums text-muted-foreground">
        {t('bankReconciliation.outstandingLabel', {
          amount: formatCurrency(Number(candidate.outstandingAmount)),
        })}
      </span>
    </button>
  )
}

function ManualResults({ manual }: { manual: BankManualMatch }) {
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
    </div>
  )
}

export function ManualMatchSection({
  manual,
  disabled,
  onSubmit,
}: {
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
      <ManualResults manual={manual} />
      <ManualAmountField manual={manual} disabled={disabled} onSubmit={onSubmit} />
    </div>
  )
}
