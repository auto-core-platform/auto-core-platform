import { useTranslation } from 'react-i18next'
import type { InventoryCountPostingPreview, PostInventoryCountInput } from '@/api/inventory-counts'
import { useBookingLock } from '@/api/usePostingLock'
import { BookingDayText } from '@/features/posting-date/BookingDayText'
import { bookingDayNote } from '@/features/posting-date/booking-lock'
import { formatIsoDateOnly } from '@/lib/format'

export type PostingDay = PostInventoryCountInput['postingDay']

type Props = {
  preview: InventoryCountPostingPreview
  today: string
  value: PostingDay
  onChange: (day: PostingDay) => void
  disabled: boolean
}

/** AUT-4893: books on the count date or today; the count date only while it lies in the past and its period is open. */
export function InventoryCountPostingDayField({ preview, today, value, onChange, disabled }: Props) {
  const { t } = useTranslation('inventory')
  const { effectiveDate, countDateBookable, countDateLockedUntil } = preview
  // The count is always of the active site.
  const lock = useBookingLock()
  const note = value === 'COUNT_DATE' || countDateLockedUntil ? bookingDayNote(effectiveDate, lock) : null
  if (!countDateBookable && !countDateLockedUntil) {
    return (
      <p className="text-sm" data-testid="inventory-count-post-booking-date">
        {t('inventoryCounts.post.bookingDate', { date: formatIsoDateOnly(today) })}
      </p>
    )
  }
  const options = [
    { day: 'COUNT_DATE' as const, label: t('inventoryCounts.post.postingDayCountDate', { date: formatIsoDateOnly(effectiveDate) }), disabled: !countDateBookable },
    { day: 'TODAY' as const, label: t('inventoryCounts.post.postingDayToday', { date: formatIsoDateOnly(today) }), disabled: false },
  ]
  return (
    <fieldset className="space-y-1 text-sm" disabled={disabled} data-testid="inventory-count-posting-day">
      <legend className="font-medium">{t('inventoryCounts.post.postingDay')}</legend>
      <div className="flex flex-col sm:flex-row sm:gap-6">
        {options.map((option) => (
          <label key={option.day} className="flex min-h-11 items-center gap-2 has-disabled:text-muted-foreground">
            <input
              type="radio"
              name="inventory-count-posting-day"
              className="size-4 accent-primary"
              checked={value === option.day}
              disabled={option.disabled}
              aria-describedby={option.disabled ? 'inventory-count-posting-day-locked' : undefined}
              onChange={() => onChange(option.day)}
            />
            {option.label}
          </label>
        ))}
      </div>
      {note?.kind === 'inClosing' || note?.kind === 'counts' ? (
        <BookingDayText id="inventory-count-posting-day-locked" note={{ ...note, refused: false }} />
      ) : countDateLockedUntil ? (
        <p id="inventory-count-posting-day-locked" className="text-warning">
          {t('inventoryCounts.post.postingDayLocked', { date: formatIsoDateOnly(countDateLockedUntil) })}
        </p>
      ) : null}
    </fieldset>
  )
}
