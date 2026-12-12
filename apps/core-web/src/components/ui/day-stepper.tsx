import { addDays, format, parseISO } from 'date-fns'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'

const ISO_FORMAT = 'yyyy-MM-dd'

/** `day` (ISO `yyyy-MM-dd`) moved by `offset` calendar days. */
export function shiftIsoDay(day: string, offset: number): string {
  return format(addDays(parseISO(day), offset), ISO_FORMAT)
}

interface DayStepperProps {
  /** ISO `yyyy-MM-dd`. */
  value: string
  onChange: (iso: string) => void
  /** ISO `yyyy-MM-dd` of today in the relevant timezone (target of the "Today" button). */
  today: string
  id?: string
}

/** Day picker for day views: previous day, `DateField`, next day and a jump back to today. */
export function DayStepper({ value, onChange, today, id }: DayStepperProps) {
  const { t } = useTranslation('common')
  const step = (offset: number) => onChange(shiftIsoDay(value || today, offset))
  return (
    <div className="flex flex-wrap items-center gap-1">
      <Button type="button" variant="outline" size="icon" className="min-h-11 min-w-11" aria-label={t('dateField.previousDay')} onClick={() => step(-1)}>
        <ChevronLeft className="h-4 w-4" />
      </Button>
      <div className="w-44">
        <DateField id={id} value={value} onChange={(iso) => iso && onChange(iso)} />
      </div>
      <Button type="button" variant="outline" size="icon" className="min-h-11 min-w-11" aria-label={t('dateField.nextDay')} onClick={() => step(1)}>
        <ChevronRight className="h-4 w-4" />
      </Button>
      <Button type="button" variant="outline" className="min-h-11" disabled={value === today} onClick={() => onChange(today)}>
        {t('dateField.today')}
      </Button>
    </div>
  )
}
