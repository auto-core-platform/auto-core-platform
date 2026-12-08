import { useTranslation } from 'react-i18next'
import { Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import {
  BANK_PERIOD_PRESETS,
  activeBankPreset,
  bankPeriodForPreset,
  type BankPeriod,
} from './bank-period-presets'

export function BankTransactionFilterBar({
  search,
  onSearchChange,
  period,
  onPeriodChange,
  hasFilters,
  onClear,
  today = new Date(),
}: {
  search: string
  onSearchChange: (value: string) => void
  period: BankPeriod
  onPeriodChange: (period: BankPeriod) => void
  hasFilters: boolean
  onClear: () => void
  today?: Date
}) {
  const { t } = useTranslation('finance')
  const activePreset = activeBankPreset(period, today)

  return (
    <div className="space-y-3" role="search">
      <div className="relative">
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
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <DateField
          value={period.dateFrom}
          onChange={(dateFrom) => onPeriodChange({ ...period, dateFrom })}
          aria-label={t('bankReconciliation.filter.dateFrom')}
        />
        <DateField
          value={period.dateTo}
          onChange={(dateTo) => onPeriodChange({ ...period, dateTo })}
          aria-label={t('bankReconciliation.filter.dateTo')}
        />
      </div>
      {hasFilters ? (
        <Button type="button" variant="ghost" size="sm" className="max-sm:min-h-11" onClick={onClear}>
          {t('bankReconciliation.filter.clear')}
        </Button>
      ) : null}
    </div>
  )
}
