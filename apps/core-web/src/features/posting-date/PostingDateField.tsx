import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { DateField } from '@/components/ui/date-field'
import { Label } from '@/components/ui/label'
import { formatDayMonth, formatMonthName } from '@/lib/format'
import { defaultPostingDate, isDayLocked, isMonthClosed, postingDateIssue } from './posting-date'

type Props = {
    documentDate: string
    /** Day the user picked; null follows the default. */
    choice: string | null
    /** Last locked day; null when nothing is locked, undefined while unknown. */
    lockDay: string | null | undefined
    onChange: (choice: string | null) => void
    onInvalidChange?: (invalid: boolean) => void
    className?: string
}

/** "Buchungsdatum" of a supplier bill or credit: prefilled, with a note when the document date is locked. */
export function PostingDateField({ documentDate, choice, lockDay: knownLockDay, onChange, onInvalidChange, className }: Props) {
    const { t, i18n } = useTranslation('finance')
    const id = useId()
    const lockDay = knownLockDay ?? null
    // Without the lock the default day is unknown, so the bill date must not stand in for it.
    const unknown = knownLockDay === undefined
    const fallback = unknown ? '' : defaultPostingDate(documentDate, lockDay)
    const value = choice ?? fallback
    const issue = postingDateIssue(choice, documentDate, lockDay)
    const moved = !choice && lockDay !== null && isDayLocked(documentDate, lockDay)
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
                aria-describedby={unknown || moved || issue ? hintId : undefined}
            />
            {issue && (
                <p id={hintId} role="alert" className="text-sm text-destructive">
                    {t(`postingDate.${issue}`)}
                </p>
            )}
            {unknown && !choice && (
                <p id={hintId} className="text-sm text-muted-foreground">
                    {t('postingDate.unknown')}
                </p>
            )}
            {moved && (
                <p id={hintId} className="text-sm text-muted-foreground" data-testid="posting-date-note">
                    {isMonthClosed(documentDate, lockDay)
                        ? t('postingDate.monthClosed', {
                              month: formatMonthName(documentDate, i18n.language),
                              date: formatDayMonth(value, i18n.language),
                          })
                        : t('postingDate.lockedUntil', {
                              lockDay: formatDayMonth(lockDay, i18n.language),
                              date: formatDayMonth(value, i18n.language),
                          })}
                </p>
            )}
        </div>
    )
}
