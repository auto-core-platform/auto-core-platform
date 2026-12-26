/**
 * AUT-4613: posting date of a supplier bill or credit, all days as `yyyy-MM-dd`. The default is the document date,
 * or the first open day when that is locked. The server applies the same rule.
 */
export function dayAfter(day: string): string {
    const date = new Date(`${day}T00:00:00.000Z`)
    date.setUTCDate(date.getUTCDate() + 1)
    return date.toISOString().slice(0, 10)
}

export function isDayLocked(day: string, lockDay: string | null): boolean {
    return lockDay !== null && day !== '' && day <= lockDay
}

export function defaultPostingDate(documentDate: string, lockDay: string | null): string {
    return lockDay !== null && isDayLocked(documentDate, lockDay) ? dayAfter(lockDay) : documentDate
}

/** Why a chosen day cannot be booked on, or null. */
export function postingDateIssue(choice: string | null, documentDate: string, lockDay: string | null): 'beforeDocument' | 'locked' | null {
    if (!choice) return null
    if (documentDate && choice < documentDate) return 'beforeDocument'
    return isDayLocked(choice, lockDay) ? 'locked' : null
}

/** A chosen day that the new document date has passed goes back to the default. */
export function keptPostingChoice(choice: string | null, documentDate: string): string | null {
    return choice && documentDate && choice < documentDate ? null : choice
}

/** True when the lock covers the whole month of the document date, so the note can name the month. */
export function isMonthClosed(documentDate: string, lockDay: string): boolean {
    const [year, month] = documentDate.split('-').map(Number)
    return lockDay >= new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
}
