import type { PurchaseInvoice } from '@/api/types'
import { formatLocalDateInZone } from '@/lib/format'

const DAY_MS = 86_400_000
/** Bills due within this many days (inclusive) get a "due soon" hint. */
const DUE_SOON_DAYS = 7
const BILL_TIME_ZONE = 'Europe/Vienna'

export type PurchaseBillDueState = { kind: 'overdue' | 'dueSoon'; days: number }

function dayNumber(isoDate: string): number | null {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null
    return Date.parse(`${isoDate}T00:00:00Z`) / DAY_MS
}

/**
 * Due state of a purchase bill. Only posted bills with an open amount can be overdue or due soon;
 * drafts and paid bills never are. Days are whole calendar days in Europe/Vienna.
 */
export function getPurchaseBillDueState(
    bill: Pick<PurchaseInvoice, 'status' | 'due_date' | 'open_amount'>,
    now: Date = new Date(),
): PurchaseBillDueState | null {
    if (bill.status !== 'POSTED') return null
    if (!(parseFloat(bill.open_amount) > 0)) return null
    const due = dayNumber(bill.due_date?.slice(0, 10) ?? '')
    const today = dayNumber(formatLocalDateInZone(now, BILL_TIME_ZONE))
    if (due === null || today === null) return null
    const diff = due - today
    if (diff < 0) return { kind: 'overdue', days: -diff }
    if (diff <= DUE_SOON_DAYS) return { kind: 'dueSoon', days: diff }
    return null
}
