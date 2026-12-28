import { useTranslation } from 'react-i18next'
import type { FollowUpOutcome } from '@/api/follow-up'
import { useFollowUpLabels } from '@/components/follow-up/follow-up-labels'
import type { PickerlContactChannel } from '@/components/vehicles/PickerlContactCell'
import { formatDate } from '@/lib/format'

type ContactSummary = {
  channel?: PickerlContactChannel
  outcome?: FollowUpOutcome | null
  actor_name?: string | null
  note?: string | null
  follow_up_on?: string | null
}

/**
 * Channel, result, person, note and follow-up day of a Pickerl contact or warranty follow-up (AUT-3671).
 * Only a Pickerl contact has a channel; each keeps the result wording of its own list.
 */
export function ContactSummaryText({ summary }: { summary: Record<string, unknown> }) {
  const { t } = useTranslation('vehicles')
  const labels = useFollowUpLabels()
  const { channel, outcome, actor_name, note, follow_up_on } = summary as ContactSummary
  const parts = [
    channel ? t(`pickerlDue.contactDialog.channels.${channel}`) : null,
    outcome && channel ? t(`pickerlDue.contactDialog.outcomes.${outcome}`) : null,
    outcome && !channel ? labels.outcome(outcome) : null,
    actor_name,
    follow_up_on ? t('followUp.resubmission', { date: formatDate(follow_up_on) }) : null,
  ].filter(Boolean)
  return (
    <div className="space-y-0.5 text-xs text-muted-foreground">
      <p className="break-words">{parts.join(' · ')}</p>
      {note ? <p className="break-words text-foreground">{note}</p> : null}
    </div>
  )
}
