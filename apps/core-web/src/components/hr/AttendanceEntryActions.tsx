import type { TFunction } from 'i18next'

import type { AttendanceEvent } from '@/api/hr'
import { Button } from '@/components/ui/button'
import type { AttendanceEntryTarget } from './AttendanceEntryDialog'

type OnAction = (target: AttendanceEntryTarget) => void

export function AddEntryButton({ t, employeeId, day, onAction }: { t: TFunction<'hr'>; employeeId: string; day: string; onAction: OnAction }) {
  return (
    <Button type='button' className='min-h-11' data-testid='attendance-add-entry' onClick={() => onAction({ mode: 'add', employeeId, day })}>
      {t('clock.addEntry')}
    </Button>
  )
}

export function EntryRowActions({ t, record, onAction }: { t: TFunction<'hr'>; record: AttendanceEvent; onAction: OnAction }) {
  if (record.voided) return null
  return (
    <div className='flex gap-2'>
      <Button type='button' variant='outline' size='sm' className='min-h-11' onClick={() => onAction({ mode: 'correct', event: record })}>
        {t('clock.correctEntry')}
      </Button>
      <Button type='button' variant='outline' size='sm' className='min-h-11' onClick={() => onAction({ mode: 'cancel', event: record })}>
        {t('clock.cancelEntry')}
      </Button>
    </div>
  )
}
