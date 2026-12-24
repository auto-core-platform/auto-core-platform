import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { formatMonthYear } from '@/lib/format'
import { shiftMonth } from '@/pages/hr/leave-month-url-state'

function monthLabel(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number)
  return formatMonthYear(new Date(Date.UTC(year, monthNumber - 1, 1)), 'UTC')
}

/** Month chooser of the attendance views: step back and forth, previous and current month. */
export function MonthSwitcher({ month, currentMonth, onChange }: { month: string; currentMonth: string; onChange: (month: string) => void }) {
  const { t } = useTranslation('common')
  const previousMonth = shiftMonth(currentMonth, -1)
  return (
    <div role='group' aria-label={t('period.quickSelect')} className='flex flex-wrap items-center gap-2'>
      <Button type='button' variant='outline' size='icon' className='min-h-11 min-w-11' aria-label={t('period.previousMonthShift')} onClick={() => onChange(shiftMonth(month, -1))}>
        <ChevronLeft />
      </Button>
      <span className='min-w-32 text-center text-sm font-medium' data-testid='month-attendance-label'>{monthLabel(month)}</span>
      <Button type='button' variant='outline' size='icon' className='min-h-11 min-w-11' aria-label={t('period.nextMonthShift')} onClick={() => onChange(shiftMonth(month, 1))}>
        <ChevronRight />
      </Button>
      <Button type='button' size='sm' className='min-h-11' variant={month === previousMonth ? 'default' : 'outline'} aria-pressed={month === previousMonth} onClick={() => onChange(previousMonth)}>
        {t('period.presets.previousMonth')}
      </Button>
      <Button type='button' size='sm' className='min-h-11' variant={month === currentMonth ? 'default' : 'outline'} aria-pressed={month === currentMonth} onClick={() => onChange(currentMonth)}>
        {t('period.presets.currentMonth')}
      </Button>
    </div>
  )
}
