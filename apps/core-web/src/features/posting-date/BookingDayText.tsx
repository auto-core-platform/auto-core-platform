import { useTranslation } from 'react-i18next'
import { dayAfter } from '@/lib/date-utils'
import { cn } from '@/lib/utils'
import { formatDayMonth, formatIsoDateOnlyLocalized, formatMonthName } from '@/lib/format'
import type { BookingDayNote } from './booking-lock'

/** Why days beside this line cannot be chosen, or that the chosen day still counts for the month in closing. */
export function BookingDayText({ id, note }: { id?: string; note: BookingDayNote | null }) {
    const { t, i18n } = useTranslation('finance')
    if (!note) return null
    const language = i18n.language
    const text =
        note.kind === 'locked'
            ? t(note.refused ? 'bookingDay.lockedDay' : 'bookingDay.locked', { date: formatIsoDateOnlyLocalized(note.lockDay, language) })
            : t(`bookingDay.${note.kind}`, {
                  month: formatMonthName(note.closingUntil, language),
                  date: formatDayMonth(dayAfter(note.closingUntil), language),
              })
    return (
        <p
            id={id}
            role={note.refused ? 'alert' : undefined}
            data-testid="booking-day-note"
            className={cn('text-sm', note.refused ? 'text-destructive' : 'text-muted-foreground')}
        >
            {text}
        </p>
    )
}
