import { useId, type ComponentProps } from 'react'
import type { BookingLock } from '@/api/usePostingLock'
import { DateField } from '@/components/ui/date-field'
import { BookingDayText } from './BookingDayText'
import { bookingDayNote, firstBookableDay } from './booking-lock'

type Props = ComponentProps<typeof DateField> & {
    /** Undefined while unknown: then every day is offered and the server decides. */
    lock: BookingLock | undefined
}

/** Date field of a booking: days closed for this person cannot be chosen, and the reason stands below (AUT-4901). */
export function BookingDateField({ lock, minDate, 'aria-describedby': describedBy, ...field }: Props) {
    const noteId = useId()
    const note = bookingDayNote(field.value, lock, minDate)
    return (
        <div className="space-y-1">
            <DateField
                {...field}
                minDate={firstBookableDay(minDate, lock)}
                refused={note?.refused}
                aria-describedby={[describedBy, note && noteId].filter(Boolean).join(' ') || undefined}
            />
            <BookingDayText id={noteId} note={note} />
        </div>
    )
}
