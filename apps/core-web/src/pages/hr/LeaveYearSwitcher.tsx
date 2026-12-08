import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'

type LeaveYearSwitcherProps = { year: number; onChange: (year: number) => void }

/** Own year picker of "Mein Urlaub"; independent of the team calendar month. */
export function LeaveYearSwitcher({ year, onChange }: LeaveYearSwitcherProps) {
  const { t } = useTranslation('hr')
  return (
    <div className='flex items-center gap-2 max-sm:[&_button]:min-h-11 max-sm:[&_button]:min-w-11'>
      <Button type='button' variant='outline' size='sm' aria-label={t('leave.previousYear')} onClick={() => onChange(year - 1)}>
        <ChevronLeft className='size-4' aria-hidden />
      </Button>
      <span className='min-w-12 text-center text-sm font-medium' data-testid='leave-year'>{year}</span>
      <Button type='button' variant='outline' size='sm' aria-label={t('leave.nextYear')} onClick={() => onChange(year + 1)}>
        <ChevronRight className='size-4' aria-hidden />
      </Button>
    </div>
  )
}
