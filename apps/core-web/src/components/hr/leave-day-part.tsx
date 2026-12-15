import type { TFunction } from 'i18next'

import type { LeaveRequest } from '@/api/hr'
import { Label } from '@/components/ui/label'

export type LeaveDayPart = LeaveRequest['dayPart']

export const LEAVE_DAY_PARTS: readonly LeaveDayPart[] = ['FULL', 'MORNING', 'AFTERNOON']

/** Half days exist for single-day bookings only (the API ignores the part for ranges). */
export function effectiveDayPart(dayPart: LeaveDayPart, startOn: string, endOn: string): LeaveDayPart {
  return startOn !== '' && startOn === endOn ? dayPart : 'FULL'
}

/** Payload field: only a half day is sent, a full day stays the default. */
export function dayPartPayload(dayPart: LeaveDayPart): { dayPart?: LeaveDayPart } {
  return dayPart === 'FULL' ? {} : { dayPart }
}

export function dayPartLabelKey(dayPart: LeaveDayPart): `leave.dayPart.${LeaveDayPart}` {
  return `leave.dayPart.${dayPart}`
}

/** Choice "ganzer Tag / Vormittag / Nachmittag", shown for a single-day booking. */
export function LeaveDayPartField({
  value,
  onChange,
  t,
}: {
  value: LeaveDayPart
  onChange: (value: LeaveDayPart) => void
  t: TFunction<'hr'>
}) {
  return (
    <div className='space-y-2'>
      <Label htmlFor='leave-day-part'>{t('leave.dayPart.label')}</Label>
      <select
        id='leave-day-part'
        className='flex h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-base md:h-10 md:text-sm'
        value={value}
        onChange={(event) => onChange(event.target.value as LeaveDayPart)}
      >
        {LEAVE_DAY_PARTS.map((part) => (
          <option key={part} value={part}>
            {t(dayPartLabelKey(part))}
          </option>
        ))}
      </select>
    </div>
  )
}
