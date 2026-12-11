import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { TimeField } from '@/components/ui/time-field'

export type BreakFormFields = {
  isClosed: boolean
  openTime: string
  closeTime: string
  /** Empty string when the day has no break. */
  breakStart: string
  breakEnd: string
}

export const DEFAULT_BREAK = { breakStart: '12:00', breakEnd: '12:30' } as const

export const WEEKDAY_NUMBERS = [1, 2, 3, 4, 5] as const

/** A break needs both ends, ends after it starts and lies inside the open window. */
export function isBreakInvalid(row: BreakFormFields): boolean {
  if (row.isClosed || (!row.breakStart && !row.breakEnd)) return false
  return !(
    row.breakStart &&
    row.breakEnd &&
    row.breakEnd > row.breakStart &&
    row.breakStart >= row.openTime &&
    row.breakEnd <= row.closeTime
  )
}

/** Copies the source day's hours and break onto Monday to Friday. */
export function applyToWeekdays<T extends BreakFormFields & { weekday: number }>(
  rows: T[],
  sourceWeekday: number,
): T[] {
  const source = rows.find((row) => row.weekday === sourceWeekday)
  if (!source) return rows
  return rows.map((row) =>
    (WEEKDAY_NUMBERS as readonly number[]).includes(row.weekday)
      ? {
          ...row,
          isClosed: source.isClosed,
          openTime: source.openTime,
          closeTime: source.closeTime,
          breakStart: source.breakStart,
          breakEnd: source.breakEnd,
        }
      : row,
  )
}

type Props = {
  day: string
  row: BreakFormFields
  disabled: boolean
  onChange: (patch: Partial<BreakFormFields>) => void
}

/** Optional break inside the open window of one weekday. */
export function WorkshopHoursBreak({ day, row, disabled, onChange }: Props) {
  const { t } = useTranslation('settings')
  if (row.isClosed) return null
  const hasBreak = Boolean(row.breakStart || row.breakEnd)

  if (!hasBreak) {
    return disabled ? null : (
      <Button
        type='button'
        variant='ghost'
        size='sm'
        className='max-sm:min-h-11'
        aria-label={t('workshopHours.breakAddAria', { day })}
        onClick={() => onChange(DEFAULT_BREAK)}
      >
        {t('workshopHours.breakAdd')}
      </Button>
    )
  }

  return (
    <div className='flex flex-wrap items-center gap-3'>
      <span className='text-sm text-muted-foreground'>{t('workshopHours.breakLabel')}</span>
      <TimeField
        aria-label={t('workshopHours.breakStartAria', { day })}
        value={row.breakStart}
        disabled={disabled}
        onChange={(time) => onChange({ breakStart: time })}
      />
      <TimeField
        aria-label={t('workshopHours.breakEndAria', { day })}
        value={row.breakEnd}
        disabled={disabled}
        onChange={(time) => onChange({ breakEnd: time })}
      />
      {disabled ? null : (
        <Button
          type='button'
          variant='ghost'
          size='sm'
          className='max-sm:min-h-11'
          aria-label={t('workshopHours.breakRemoveAria', { day })}
          onClick={() => onChange({ breakStart: '', breakEnd: '' })}
        >
          {t('workshopHours.breakRemove')}
        </Button>
      )}
    </div>
  )
}
