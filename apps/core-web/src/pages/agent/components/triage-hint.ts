import { differenceInCalendarDays } from 'date-fns'
import type { TFunction } from 'i18next'
import type { AgentSupervisionTriageItem } from '@/api/agent-supervision-triage'

/** "Kunde · Kennzeichen · Auftrag" for the palette entry and the button name. */
export function triageHintLabel(t: TFunction<'agent'>, item: AgentSupervisionTriageItem): string {
  const subject = item.subject
  return [
    t(`approvals.triageReason.${item.reason}`, { defaultValue: item.reason }),
    subject?.customer_name,
    subject?.vehicle_plate ?? subject?.loaner_plate,
    subject?.order_number,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** How long a loaner hint is overdue, by calendar days; null for other hints. */
export function triageAgeText(
  t: TFunction<'agent'>,
  item: AgentSupervisionTriageItem,
  now: Date = new Date(),
): string | null {
  if (item.kind !== 'OVERDUE_LOANER' || !item.due_at) return null
  const count = Math.max(0, differenceInCalendarDays(now, new Date(item.due_at)))
  const key = item.reason === 'LOANER_NOT_PICKED_UP' ? 'notPickedUp' : 'overdue'
  return count === 0 ? t(`approvals.age.${key}Today`) : t(`approvals.age.${key}`, { count })
}

export function triageOpenLabel(t: TFunction<'agent'>, reason: string): string {
  if (reason === 'LOANER_NOT_PICKED_UP') return t('approvals.openReservation')
  if (reason === 'LOANER_RETURN_OVERDUE') return t('approvals.openReturn')
  return t('approvals.openRecord')
}
