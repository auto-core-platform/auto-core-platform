import type { Invoice } from '@/api/types'

type InvoiceOverdueFields = Pick<Invoice, 'status' | 'due_date' | 'outstanding_amount'>

const OVERDUE_STATUSES = new Set(['FINALIZED', 'ISSUED'])
const DAY_MS = 86_400_000

function startOfUtcDay(timestamp: number) {
  return new Date(timestamp).setUTCHours(0, 0, 0, 0)
}

/**
 * Whole days past the due date, or 0 when the invoice is not overdue. Same cut-off as the API list filter:
 * due today is not overdue. Settled, credited (outstanding <= 0), draft and cancelled invoices are never overdue.
 */
export function getInvoiceOverdueDays(invoice: InvoiceOverdueFields, now: number = Date.now()): number {
  if (!OVERDUE_STATUSES.has(invoice.status) || !invoice.due_date) return 0
  if (!(Number(invoice.outstanding_amount) > 0)) return 0
  const due = new Date(invoice.due_date).getTime()
  if (Number.isNaN(due)) return 0
  const days = Math.floor((startOfUtcDay(now) - startOfUtcDay(due)) / DAY_MS)
  return days > 0 ? days : 0
}
