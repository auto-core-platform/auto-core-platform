import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { BookingLock } from '@/api/usePostingLock'
import { DateField } from '@/components/ui/date-field'
import { Label } from '@/components/ui/label'
import { formatDayMonth, formatMonthName } from '@/lib/format'
import { BookingDayText } from './BookingDayText'
import { bookingDayNote, countsInClosing, isClosingForCaller } from './booking-lock'
import { defaultPostingDate, isDayLocked, isMonthClosed, postingDateIssue } from './posting-date'

type Props = {
    documentDate: string
    /** Day the user picked; null follows the default. */
    choice: string | null
    /** Days closed for this person; undefined while unknown. */
    lock: BookingLock | undefined
    onChange: (choice: string | null) => void
    onInvalidChange?: (invalid: boolean) => void
    className?: string
}

type NoteProps = { id: string; value: string; documentDate: string; lock: BookingLock | undefined; chosen: boolean; issue: ReturnType<typeof postingDateIssue> }

/** One line under the field: what is wrong with the chosen day, or where the booking goes. */
function postingNote({ value, documentDate, lock, chosen, issue }: Omit<NoteProps, 'id'>) {
    if (!lock) return issue ?? (chosen ? null : 'unknown')
    const { lockDay } = lock
    // A day the lock date covers is locked for everyone, also while a later month is in closing.
    const inClosing = (day: string) => isClosingForCaller(lock) && !isDayLocked(day, lock.lockedUntil)
    if (issue) return issue === 'locked' && inClosing(value) ? 'day' : issue
    if (!chosen && lockDay && isDayLocked(documentDate, lockDay)) {
        if (inClosing(documentDate)) return 'monthInClosing'
        return isMonthClosed(documentDate, lockDay) ? 'monthClosed' : 'lockedUntil'
    }
    return countsInClosing(value, lock) ? 'day' : null
}

function PostingDateNote({ id, ...state }: NoteProps) {
    const { t, i18n } = useTranslation('finance')
    const note = postingNote(state)
    if (!note) return null
    if (note === 'day') return <BookingDayText id={id} note={bookingDayNote(state.value, state.lock)} />
    if (note === 'locked' || note === 'beforeDocument') {
        return (
            <p id={id} role="alert" className="text-sm text-destructive">
                {t(`postingDate.${note}`)}
            </p>
        )
    }
    return (
        <p id={id} className="text-sm text-muted-foreground" data-testid={note === 'unknown' ? undefined : 'posting-date-note'}>
            {t(`postingDate.${note}`, {
                month: state.documentDate ? formatMonthName(state.documentDate, i18n.language) : '',
                lockDay: formatDayMonth(state.lock?.lockDay ?? '', i18n.language),
                date: formatDayMonth(state.value, i18n.language),
            })}
        </p>
    )
}

/** "Buchungsdatum" of a supplier bill or credit: prefilled, with a note when the document date is locked. */
export function PostingDateField({ documentDate, choice, lock, onChange, onInvalidChange, className }: Props) {
    const { t } = useTranslation('finance')
    const id = useId()
    const lockDay = lock?.lockDay ?? null
    // Without the lock the default day is unknown, so the bill date must not stand in for it.
    const fallback = lock ? defaultPostingDate(documentDate, lockDay) : ''
    const value = choice ?? fallback
    const note: Omit<NoteProps, 'id'> = { value, documentDate, lock, chosen: Boolean(choice), issue: postingDateIssue(choice, documentDate, lockDay) }
    const hintId = `${id}-hint`

    return (
        <div className="space-y-2">
            <Label htmlFor={id}>{t('postingDate.label')}</Label>
            {/* A new default starts a new field: the old text must not be checked against the new minimum, which
                would report an invalid date for one render and stop the running autosave. */}
            <DateField
                key={fallback}
                id={id}
                className={className}
                value={value}
                // Days before the document date and locked days cannot be picked or saved.
                minDate={fallback || documentDate || undefined}
                onInvalidChange={onInvalidChange}
                onChange={(next) => onChange(next === '' || next === fallback ? null : next)}
                aria-describedby={postingNote(note) ? hintId : undefined}
            />
            <PostingDateNote id={hintId} {...note} />
        </div>
    )
}
