import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Search, SlidersHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatIsoDateOnly } from '@/lib/format'
import { shortIban } from './BankImportStatus'
import {
  BANK_PERIOD_PRESETS,
  activeBankPreset,
  bankPeriodForPreset,
  type BankPeriod,
} from './bank-period-presets'

const ALL_ACCOUNTS = '__all__'

function BankAccountFilter({
  accounts,
  account,
  onChange,
}: {
  accounts: readonly string[]
  account: string
  onChange: (iban: string) => void
}) {
  const { t } = useTranslation('finance')
  return (
    <div className="grid gap-1.5 sm:max-w-xs lg:flex lg:items-center lg:gap-2">
      <Label htmlFor="bank-account-filter">{t('bankReconciliation.filter.account')}</Label>
      <Select value={account || ALL_ACCOUNTS} onValueChange={(value) => onChange(value === ALL_ACCOUNTS ? '' : value)}>
        <SelectTrigger id="bank-account-filter" className="min-h-11 w-full lg:w-40">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL_ACCOUNTS}>{t('bankReconciliation.filter.allAccounts')}</SelectItem>
          {accounts.map((iban) => (
            <SelectItem key={iban} value={iban}>
              {shortIban(iban)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

/** What the closed "Filter" panel is hiding: period first, then account. */
function useActiveFilterLabels(period: BankPeriod, account: string, today: Date): string[] {
  const { t } = useTranslation('finance')
  const preset = activeBankPreset(period, today)
  const labels: string[] = []
  if (preset && preset !== 'all') {
    labels.push(t(`bankReconciliation.filter.preset.${preset}`))
  } else {
    if (period.dateFrom) labels.push(`${t('bankReconciliation.filter.dateFrom')} ${formatIsoDateOnly(period.dateFrom)}`)
    if (period.dateTo) labels.push(`${t('bankReconciliation.filter.dateTo')} ${formatIsoDateOnly(period.dateTo)}`)
  }
  if (account) labels.push(shortIban(account))
  return labels
}

/** Phone and tablet: search stays visible, period, dates and account sit behind "Filter". */
function CollapsedFilters({
  searchField,
  activeLabels,
  forceOpen,
  reset,
  children,
}: {
  searchField: ReactNode
  activeLabels: readonly string[]
  /** Keeps the panel open while it holds an error. */
  forceOpen: boolean
  reset: ReactNode
  children: ReactNode
}) {
  const { t } = useTranslation('finance')
  const [requested, setRequested] = useState(false)
  const open = requested || forceOpen
  return (
    <div className="space-y-3" role="search">
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">{searchField}</div>
        <Button
          type="button"
          variant="outline"
          className="min-h-11 shrink-0"
          data-action-exempt="ui-state"
          aria-expanded={open}
          aria-controls="bank-filter-panel"
          onClick={() => setRequested(!open)}
        >
          <SlidersHorizontal className="mr-2 h-4 w-4" aria-hidden="true" />
          {t('bankReconciliation.filter.toggle')}
          {activeLabels.length > 0 ? <span className="ml-1.5 tabular-nums">({activeLabels.length})</span> : null}
        </Button>
      </div>
      <div id="bank-filter-panel" className="space-y-3" hidden={!open}>
        {children}
      </div>
      {reset || activeLabels.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {!open && activeLabels.length > 0 ? (
            <p className="text-sm font-medium" data-testid="bank-active-filters">
              {activeLabels.join(' · ')}
            </p>
          ) : null}
          {reset}
        </div>
      ) : null}
    </div>
  )
}

/** Quick periods, the two date fields and the account: inline on wide screens, inside "Filter" below. */
function BankFilterFields({
  period,
  onPeriodChange,
  periodReversed,
  accounts,
  account,
  onAccountChange,
  today,
}: {
  period: BankPeriod
  onPeriodChange: (period: BankPeriod) => void
  periodReversed: boolean
  accounts: readonly string[]
  account: string
  onAccountChange?: (iban: string) => void
  today: Date
}) {
  const { t } = useTranslation('finance')
  const activePreset = activeBankPreset(period, today)
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {BANK_PERIOD_PRESETS.map((preset) => (
          <Button
            key={preset}
            type="button"
            size="sm"
            variant={activePreset === preset ? 'default' : 'outline'}
            aria-pressed={activePreset === preset}
            className="max-lg:min-h-11"
            onClick={() => onPeriodChange(bankPeriodForPreset(preset, today))}
          >
            {t(`bankReconciliation.filter.preset.${preset}`)}
          </Button>
        ))}
      </div>
      <div className="grid grid-cols-1 items-start gap-2 sm:grid-cols-2 lg:flex lg:gap-x-3">
        <div className="grid gap-1.5 lg:w-56 lg:grid-cols-[auto_minmax(0,1fr)] lg:items-center lg:gap-x-2">
          <Label htmlFor="bank-date-from">{t('bankReconciliation.filter.dateFrom')}</Label>
          <DateField
            id="bank-date-from"
            value={period.dateFrom}
            onChange={(dateFrom) => onPeriodChange({ ...period, dateFrom })}
          />
        </div>
        <div className="grid gap-1.5 lg:w-56 lg:grid-cols-[auto_minmax(0,1fr)] lg:items-center lg:gap-x-2">
          <Label htmlFor="bank-date-to">{t('bankReconciliation.filter.dateTo')}</Label>
          <DateField
            id="bank-date-to"
            value={period.dateTo}
            minDate={period.dateFrom || undefined}
            aria-invalid={periodReversed ? true : undefined}
            aria-describedby={periodReversed ? 'bank-date-to-error' : undefined}
            onChange={(dateTo) => onPeriodChange({ ...period, dateTo })}
          />
          {periodReversed ? (
            <p id="bank-date-to-error" role="alert" className="text-sm text-destructive lg:col-start-2">
              {t('bankReconciliation.filter.toBeforeFrom')}
            </p>
          ) : null}
        </div>
      </div>
      {accounts.length > 1 && onAccountChange ? (
        <BankAccountFilter accounts={accounts} account={account} onChange={onAccountChange} />
      ) : null}
    </>
  )
}

export function BankTransactionFilterBar({
  search,
  onSearchChange,
  period,
  onPeriodChange,
  hasFilters,
  periodReversed = false,
  onClear,
  accounts = [],
  account = '',
  onAccountChange,
  today = new Date(),
  collapsible = false,
}: {
  search: string
  onSearchChange: (value: string) => void
  period: BankPeriod
  onPeriodChange: (period: BankPeriod) => void
  hasFilters: boolean
  /** The end lies before the start: explained under "Bis", no request goes out. */
  periodReversed?: boolean
  onClear: () => void
  /** Known receiving accounts; the filter shows only with more than one. */
  accounts?: readonly string[]
  account?: string
  onAccountChange?: (iban: string) => void
  today?: Date
  /** Hides period, dates and account behind a "Filter" button. */
  collapsible?: boolean
}) {
  const { t } = useTranslation('finance')
  const activeLabels = useActiveFilterLabels(period, account, today)

  const searchField = (
    <div className="relative lg:min-w-64 lg:flex-1">
      <Search
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        type="search"
        value={search}
        onChange={(event) => onSearchChange(event.target.value)}
        placeholder={t('bankReconciliation.filter.searchPlaceholder')}
        aria-label={t('bankReconciliation.filter.searchLabel')}
        className="pl-9"
        maxLength={200}
      />
    </div>
  )
  const fields = (
    <BankFilterFields
      period={period}
      onPeriodChange={onPeriodChange}
      periodReversed={periodReversed}
      accounts={accounts}
      account={account}
      onAccountChange={onAccountChange}
      today={today}
    />
  )
  const reset = hasFilters ? (
    <Button type="button" variant="ghost" size="sm" className="max-lg:min-h-11" onClick={onClear}>
      {t('bankReconciliation.filter.clear')}
    </Button>
  ) : null

  if (collapsible) {
    return (
      <CollapsedFilters searchField={searchField} activeLabels={activeLabels} forceOpen={periodReversed} reset={reset}>
        {fields}
      </CollapsedFilters>
    )
  }

  return (
    <div className="space-y-3 lg:flex lg:flex-wrap lg:items-center lg:gap-x-3 lg:gap-y-2 lg:space-y-0" role="search">
      {searchField}
      {fields}
      {reset}
    </div>
  )
}
