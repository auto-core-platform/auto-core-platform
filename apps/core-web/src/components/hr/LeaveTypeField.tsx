import type { TFunction } from 'i18next'

import { Label } from '@/components/ui/label'
import { BOOKABLE_LEAVE_TYPES, type BookableLeaveType, deductsLeave, leaveTypeLabelKey } from './leave-type'

export function LeaveTypeField({
  value,
  onChange,
  t,
}: {
  value: BookableLeaveType
  onChange: (value: BookableLeaveType) => void
  t: TFunction<'hr'>
}) {
  return (
    <div className='space-y-2'>
      <Label htmlFor='leave-type'>{t('leave.bookingSheet.type')}</Label>
      <select
        id='leave-type'
        className='flex h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-base md:h-10 md:text-sm'
        value={value}
        aria-describedby={deductsLeave(value) ? undefined : 'leave-type-hint'}
        onChange={(event) => onChange(event.target.value as BookableLeaveType)}
      >
        {BOOKABLE_LEAVE_TYPES.map((type) => (
          <option key={type} value={type}>
            {t(leaveTypeLabelKey(type))}
          </option>
        ))}
      </select>
      {deductsLeave(value) ? null : (
        <p id='leave-type-hint' className='text-sm text-muted-foreground'>
          {t('leave.bookingSheet.typeNoDeduction')}
        </p>
      )}
    </div>
  )
}
