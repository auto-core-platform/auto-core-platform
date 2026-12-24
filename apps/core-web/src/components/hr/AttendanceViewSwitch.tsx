import type { TFunction } from 'i18next'

import { Button } from '@/components/ui/button'
import type { AttendanceView } from '@/pages/hr/clock-url-state'

export function AttendanceViewSwitch({ view, onChange, t, withRules = true }: { view: AttendanceView; onChange: (view: AttendanceView) => void; t: TFunction<'hr'>; withRules?: boolean }) {
  const options = [['day', t('clock.view.day')], ['month', t('clock.view.month')], ['rules', t('clock.view.rules')]] as const
  return (
    <div role='group' aria-label={t('clock.view.label')} className='flex gap-2'>
      {options.filter(([option]) => withRules || option !== 'rules').map(([option, label]) => (
        <Button
          key={option}
          type='button'
          size='sm'
          className='min-h-11'
          variant={view === option ? 'default' : 'outline'}
          aria-pressed={view === option}
          onClick={() => onChange(option)}
        >
          {label}
        </Button>
      ))}
    </div>
  )
}
