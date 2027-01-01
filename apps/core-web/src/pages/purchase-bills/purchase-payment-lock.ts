import { readFiscalLockDay } from '@/lib/credit-note-date'
import { getErrorCode } from '@/lib/error-utils'
import { parseLocalDate } from '@/lib/date-utils'
import { formatDate, formatMonthYear } from '@/lib/format'

/**
 * AUT-4614: month and lock day for the message when the server refused `day` (yyyy-MM-dd) as locked, or null for any
 * other error. A month in closing is not locked: its own message names the first open day and accounting (AUT-4901).
 */
export function lockedPaymentPeriod(error: unknown, day: string): { month: string; date: string } | null {
    if (getErrorCode(error) === 'FISCAL_PERIOD_IN_CLOSING') return null
    const lockDay = parseLocalDate(readFiscalLockDay(error) ?? '')
    if (!lockDay) return null
    return { month: formatMonthYear(new Date(`${day}T12:00:00Z`), 'UTC'), date: formatDate(lockDay) }
}
