import type { BookingLock } from '@/api/usePostingLock'
import { addLocalDays } from '@/lib/format'
import { readFiscalLockDay } from '@/lib/credit-note-date'
import { getErrorCode } from '@/lib/error-utils'
import { isDayLocked } from './posting-date'

/**
 * AUT-4901: what a date field says about the days closed for this person, all days as `yyyy-MM-dd`.
 * `locked` and `inClosing` name days that cannot be chosen, `counts` a day that still goes into the month in closing.
 */
export type BookingDayNote =
    | { kind: 'locked'; lockDay: string; refused: boolean }
    | { kind: 'inClosing'; closingUntil: string; refused: boolean }
    | { kind: 'counts'; closingUntil: string; refused: false }

/** The month in closing takes no booking of this person; accounting still may book there. */
export function isClosingForCaller(lock: BookingLock): boolean {
    return Boolean(lock.closingUntil) && lock.lockDay === lock.closingUntil
}

/** The day is in the month in closing and this person may still book there. */
export function countsInClosing(day: string, lock: BookingLock): boolean {
    if (!lock.closingUntil || !day || isClosingForCaller(lock)) return false
    return day <= lock.closingUntil && !isDayLocked(day, lock.lockDay)
}

/** `earliest`: no day before it can be chosen anyway, so a lock before it needs no word. */
export function bookingDayNote(day: string, lock: BookingLock | undefined, earliest?: string): BookingDayNote | null {
    if (!lock) return null
    if (countsInClosing(day, lock)) return { kind: 'counts', closingUntil: lock.closingUntil!, refused: false }
    const { lockDay } = lock
    const refused = isDayLocked(day, lockDay)
    if (!lockDay || (!refused && earliest && earliest > lockDay)) return null
    return isClosingForCaller(lock) ? { kind: 'inClosing', closingUntil: lockDay, refused } : { kind: 'locked', lockDay, refused }
}

/** First day that can be chosen: the field's own minimum, or the day after the last closed one. */
export function firstBookableDay(minDate: string | undefined, lock: BookingLock | undefined): string | undefined {
    const open = lock?.lockDay ? addLocalDays(lock.lockDay, 1) : undefined
    if (!open) return minDate
    return minDate && minDate > open ? minDate : open
}

/** What the server named when it refused a closed day, or null for any other error: newer than the lock that was read. */
export function refusedLock(error: unknown): BookingLock | null {
    const lockDay = readFiscalLockDay(error)
    if (!lockDay) return null
    const inClosing = getErrorCode(error) === 'FISCAL_PERIOD_IN_CLOSING'
    return { lockDay, lockedUntil: inClosing ? null : lockDay, closingUntil: inClosing ? lockDay : null }
}

/** The lock the field explains: the refused one while its day is still chosen, else the one that was read. */
export function lockOfDay(day: string, refused: BookingLock | null, known: BookingLock | undefined): BookingLock | undefined {
    return refused && isDayLocked(day, refused.lockDay) ? refused : known
}
