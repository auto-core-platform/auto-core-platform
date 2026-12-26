import { readFiscalLockDay } from '@/lib/credit-note-date'
import { parseLocalDate } from '@/lib/date-utils'
import { formatDate, formatMonthYear } from '@/lib/format'

/**
 * AUT-4614: month and lock day for the message when the server refused `day` (yyyy-MM-dd) as locked, or null for any
 * other error.
 */
export function lockedPaymentPeriod(error: unknown, day: string): { month: string; date: string } | null {
    const lockDay = parseLocalDate(readFiscalLockDay(error) ?? '')
    if (!lockDay) return null
    return { month: formatMonthYear(new Date(`${day}T12:00:00Z`), 'UTC'), date: formatDate(lockDay) }
}
