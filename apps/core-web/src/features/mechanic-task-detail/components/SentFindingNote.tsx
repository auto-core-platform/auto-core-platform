import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { formatDateTime, formatTimeInZone } from '@/lib/format'
import { formatLocalDateInZone } from '@/lib/format/timezone'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import type { SentFinding } from '../hooks/useSubmitMechanicFinding'

export type FindingNoteValue = Omit<SentFinding, 'text'>

function findingAnswer(t: TFunction<'workshop'>, { status, reason, customerApproved }: FindingNoteValue): string {
  if (customerApproved) return t('mechanic.taskDetail.finding.status.CUSTOMER_APPROVED')
  switch (status) {
    case 'APPROVED':
    case 'EXECUTED':
      return t('mechanic.taskDetail.finding.status.ACCEPTED')
    case 'REJECTED':
      return reason
        ? t('mechanic.taskDetail.finding.status.REJECTED_REASON', { reason })
        : t('mechanic.taskDetail.finding.status.REJECTED')
    case 'EXPIRED':
      return t('mechanic.taskDetail.finding.status.EXPIRED')
    case 'FAILED':
      return t('mechanic.taskDetail.finding.status.FAILED')
    default:
      return t('mechanic.taskDetail.finding.status.PENDING')
  }
}

/** "Sent at 08:41" today; an older finding carries its date. */
function sentLine(t: TFunction<'workshop'>, sentAt: string): string {
  const sentDay = formatLocalDateInZone(new Date(sentAt), DEFAULT_TIME_ZONE)
  if (sentDay === formatLocalDateInZone(new Date(), DEFAULT_TIME_ZONE)) {
    return t('mechanic.taskDetail.finding.sentAt', { time: formatTimeInZone(sentAt, DEFAULT_TIME_ZONE) ?? '' })
  }
  return t('mechanic.taskDetail.finding.sentOn', { dateTime: formatDateTime(sentAt) })
}

export function SentFindingNote({ sentFinding }: { sentFinding: FindingNoteValue }) {
  const { t } = useTranslation('workshop')
  return (
    <p className="min-w-0 break-words text-sm text-muted-foreground" role="status">
      {sentLine(t, sentFinding.sentAt)} – {findingAnswer(t, sentFinding)}
    </p>
  )
}
