import { Mail, MessageSquare, Phone, Send, User } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { formatDate } from '@/lib/format'
import { cn } from '@/lib/utils'

export type PickerlContactOutcome = 'REACHED' | 'NO_ANSWER' | 'APPOINTMENT_BOOKED' | 'DECLINED'
export type PickerlContactChannel = 'PHONE' | 'EMAIL' | 'SMS' | 'IN_PERSON' | 'POST'

function ChannelIcon({ channel }: { channel: PickerlContactChannel }) {
  const cls = 'h-3.5 w-3.5 shrink-0 text-muted-foreground'
  switch (channel) {
    case 'PHONE':
      return <Phone className={cls} />
    case 'EMAIL':
      return <Mail className={cls} />
    case 'SMS':
      return <MessageSquare className={cls} />
    case 'IN_PERSON':
      return <User className={cls} />
    case 'POST':
      return <Send className={cls} />
  }
}

export function PickerlContactCell({
  contactedAt,
  channel,
  actorName,
  note,
  followUpOn,
  outcome,
  emDash,
  dimmed,
}: {
  contactedAt: string | null
  channel: PickerlContactChannel | null
  actorName: string | null
  note?: string | null
  followUpOn?: string | null
  outcome?: PickerlContactOutcome | null
  emDash: string
  dimmed?: boolean
}) {
  const { t } = useTranslation('vehicles')
  if (!contactedAt || !channel) {
    return <span className={cn(dimmed && 'text-muted-foreground opacity-60')}>{emDash}</span>
  }
  const channelLabel = t(`pickerlDue.contactDialog.channels.${channel}`)
  const dateLabel = formatDate(contactedAt)
  return (
    <div
      className={cn(
        'flex items-start gap-1.5 text-sm max-sm:whitespace-normal',
        dimmed && 'text-muted-foreground opacity-60',
      )}
    >
      <span className="mt-0.5 shrink-0">
        <ChannelIcon channel={channel} />
      </span>
      <span className="min-w-0 break-words">
        {dateLabel} · {channelLabel}
        {actorName ? ` · ${actorName}` : ''}
        {note ? (
          <span className="block text-xs text-muted-foreground" data-testid="pickerl-contact-note">
            {note}
          </span>
        ) : null}
        {followUpOn ? (
          <span className="block text-xs font-medium" data-testid="pickerl-contact-follow-up">
            {t('pickerlDue.followUpLabel', { date: formatDate(followUpOn) })}
          </span>
        ) : null}
        {outcome && (
          <span
            data-testid="pickerl-contact-outcome"
            className="mt-1 block w-fit rounded-md border px-1.5 py-0.5 text-xs font-medium"
          >
            {t(`pickerlDue.contactDialog.outcomes.${outcome}`)}
          </span>
        )}
      </span>
    </div>
  )
}

export function PickerlPhoneCell({
  phone,
  phoneConsentAllowed,
  emDash,
}: {
  phone: string
  phoneConsentAllowed: boolean
  emDash: string
}) {
  const { t } = useTranslation('vehicles')
  if (phoneConsentAllowed) {
    if (!phone) {
      return <span>{emDash}</span>
    }
    return (
      <a
        href={`tel:${phone}`}
        className="inline-flex items-center gap-1.5 text-primary underline-offset-4 hover:underline max-sm:min-h-11"
        onClick={(e) => e.stopPropagation()}
      >
        <Phone className="h-3.5 w-3.5 shrink-0" />
        <span>{phone}</span>
      </a>
    )
  }

  return (
    <div className="space-y-0.5 text-muted-foreground opacity-70">
      <div>{phone || emDash}</div>
      <div className="text-xs">{t('pickerlDue.noPhoneConsentHint')}</div>
      <div className="text-xs">{t('pickerlDue.obtainConsentHint')}</div>
    </div>
  )
}
