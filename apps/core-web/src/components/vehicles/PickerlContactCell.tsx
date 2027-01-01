import { Mail, MessageSquare, Phone, Send, User } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { formatDate } from '@/lib/format'
import { CustomerOtherPhones } from '@/components/customers/CustomerOtherPhones'
import { PhoneContactBadge, type PhoneContact } from '@/components/customers/phone-contact-badge'
import { useFollowUpLabels } from '@/components/follow-up/follow-up-labels'
import type { CustomerPhoneNumber } from '@/lib/phone-digits'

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
}: {
  contactedAt: string | null
  channel: PickerlContactChannel | null
  actorName: string | null
  note?: string | null
  followUpOn?: string | null
  outcome?: PickerlContactOutcome | null
  emDash: string
}) {
  const { t } = useTranslation('vehicles')
  const outcomeLabels = useFollowUpLabels()
  if (!contactedAt || !channel) {
    return <span>{emDash}</span>
  }
  const channelLabel = t(`pickerlDue.contactDialog.channels.${channel}`)
  const dateLabel = formatDate(contactedAt)
  return (
    <div className="flex items-start gap-1.5 text-sm max-sm:whitespace-normal">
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
            {outcomeLabels.outcome(outcome)}
          </span>
        )}
      </span>
    </div>
  )
}

type PickerlPhoneProps = {
  phone: string
  phoneContact: PhoneContact
  /** The ban is named next to the customer, so no "obtain consent" hint here. */
  doNotContact?: boolean
  emDash: string
}

/** The number to call; the customer's others stay plain text, a consent covers the preferred number only. */
export function PickerlPhoneCell({ furtherPhones, ...props }: PickerlPhoneProps & { furtherPhones?: CustomerPhoneNumber[] }) {
  return (
    <div className="flex items-center gap-1">
      <PreferredPhone {...props} />
      <CustomerOtherPhones phones={furtherPhones} shown={[props.phone]} callable={false} />
    </div>
  )
}

function PreferredPhone({ phone, phoneContact, doNotContact = false, emDash }: PickerlPhoneProps) {
  if (doNotContact) {
    return <span className="text-muted-foreground">{phone || emDash}</span>
  }
  if (phoneContact === 'GRANTED') {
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
    <div className="flex items-center gap-2 whitespace-nowrap">
      <span className="text-muted-foreground">{phone || emDash}</span>
      <PhoneContactBadge state={phoneContact} noConsentTestId="pickerl-no-consent-badge" />
    </div>
  )
}
