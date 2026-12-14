import type { TFunction } from 'i18next'

import type { AttendanceEvent } from '@/api/hr'
import { Button } from '@/components/ui/button'
import type { AttendanceEntryTarget } from './AttendanceEntryDialog'
import { findPartnerEvent } from './attendance-entry-partner'

type OnAction = (target: AttendanceEntryTarget) => void

export function AddEntryButton({ t, employeeId, day, onAction }: { t: TFunction<'hr'>; employeeId: string; day: string; onAction: OnAction }) {
  return (
    <div className='flex flex-wrap gap-2'>
      <Button type='button' variant='outline' className='min-h-11' data-testid='attendance-add-shift' onClick={() => onAction({ mode: 'shift', employeeId, day })}>
        {t('clock.addShift')}
      </Button>
      <Button type='button' className='min-h-11' data-testid='attendance-add-entry' onClick={() => onAction({ mode: 'add', employeeId, day })}>
        {t('clock.addEntry')}
      </Button>
    </div>
  )
}

export function EntryRowActions({ t, record, dayEvents, onAction }: { t: TFunction<'hr'>; record: AttendanceEvent; dayEvents: readonly AttendanceEvent[]; onAction: OnAction }) {
  if (record.voided) return null
  return (
    <div className='flex gap-2'>
      <Button type='button' variant='outline' size='sm' className='min-h-11' onClick={() => onAction({ mode: 'correct', event: record })}>
        {t('clock.correctEntry')}
      </Button>
      <Button type='button' variant='outline' size='sm' className='min-h-11' onClick={() => onAction({ mode: 'cancel', event: record, partner: findPartnerEvent(dayEvents, record) })}>
        {t('clock.cancelEntry')}
      </Button>
    </div>
  )
}
