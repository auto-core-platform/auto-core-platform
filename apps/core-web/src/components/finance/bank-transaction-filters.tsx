import { useTranslation } from 'react-i18next'
import { Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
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
}) {
  const { t } = useTranslation('finance')
  const activePreset = activeBankPreset(period, today)

  return (
    <div className="space-y-3 lg:flex lg:flex-wrap lg:items-center lg:gap-x-3 lg:gap-y-2 lg:space-y-0" role="search">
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
      <div className="flex flex-wrap gap-2">
        {BANK_PERIOD_PRESETS.map((preset) => (
          <Button
            key={preset}
            type="button"
            size="sm"
            variant={activePreset === preset ? 'default' : 'outline'}
            aria-pressed={activePreset === preset}
            className="max-sm:min-h-11"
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
      {hasFilters ? (
        <Button type="button" variant="ghost" size="sm" className="max-sm:min-h-11" onClick={onClear}>
          {t('bankReconciliation.filter.clear')}
        </Button>
      ) : null}
    </div>
  )
}
