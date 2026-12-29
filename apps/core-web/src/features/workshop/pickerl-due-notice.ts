import { formatPickerlMonth, type PickerlDue } from '@/features/vehicle-stock/pickerl-month'

/** AUT-3922: intake names the §57a from this many months before the due month. */
const DUE_SOON_MONTHS = 3

/** MM/YYYY when the §57a is overdue or due within three months; null otherwise and while unknown. */
export function intakePickerlMonth(due: PickerlDue | null | undefined, today = new Date()): string | null {
  if (!due?.due_month || due.status === 'UNKNOWN') return null
  const [year, month] = due.due_month.split('-').map(Number)
  const monthsAhead = (year - today.getFullYear()) * 12 + month - (today.getMonth() + 1)
  const pressing = due.status === 'OVERDUE' || due.status === 'IN_GRACE' || monthsAhead <= DUE_SOON_MONTHS
  return pressing ? formatPickerlMonth(due.due_month) : null
}
