import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { lastMonthEnd, lastYearEnd, type StockAsOf } from './stock-as-of'

const ERROR_ID = 'stock-as-of-error'

/** Stichtag of the stock age report with the two days the accounting asks for. */
export function StockAsOfField({ asOf, onChange }: { asOf: StockAsOf; onChange: (day: string) => void }) {
  const { t } = useTranslation('vehicleStock')
  const pick = (day: string) => onChange(day === asOf.today ? '' : day)
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="grid gap-1">
        <label className="grid gap-1 text-sm">{t('reports.asOf')}
          <DateField aria-label={t('reports.asOf')} value={asOf.day} maxDate={asOf.today} onChange={pick} aria-invalid={asOf.error ? true : undefined} aria-describedby={asOf.error ? ERROR_ID : undefined} />
        </label>
        {asOf.error ? <span id={ERROR_ID} role="alert" className="text-sm text-destructive">{t(`reports.${asOf.error}`)}</span> : null}
      </div>
      <Button type="button" variant="outline" className="max-sm:min-h-11" data-action-exempt="ui-state" onClick={() => pick(lastMonthEnd(asOf.today))}>{t('reports.asOfLastMonthEnd')}</Button>
      <Button type="button" variant="outline" className="max-sm:min-h-11" data-action-exempt="ui-state" onClick={() => pick(lastYearEnd(asOf.today))}>{t('reports.asOfLastYearEnd')}</Button>
    </div>
  )
}
