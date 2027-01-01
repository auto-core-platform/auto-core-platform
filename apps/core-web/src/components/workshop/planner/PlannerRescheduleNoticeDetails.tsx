import { Mail, Phone, BellOff, PhoneCall, PhoneMissed } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { RescheduleNoticeDecision, RescheduleNoticeStatus } from '@/api/workshop-reschedule-notice'
import { contactHref, hasPhoneDigits, type ContactKind } from '@/components/contact/contact-href'
import { CustomerOtherPhones } from '@/components/customers/CustomerOtherPhones'
import { Button } from '@/components/ui/button'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { formatDateTime } from '@/lib/format/display'
import type { PlannerMove } from './planner-reschedule-notice'

const EMAIL_REASON_ID = 'planner-reschedule-notice-email-reason'

/** Old and new appointment: the labels of the move (with the bay), else the times the server holds. */
export function RescheduleNoticeSlots({ move, status }: { move?: PlannerMove; status?: RescheduleNoticeStatus }) {
  const { t } = useTranslation('workshop')
  const at = (iso: string | undefined) => (iso ? formatDateTime(iso, { timeZone: status?.timeZone }) : undefined)
  const before = move?.previousLabel ?? at(status?.previousStartAt)
  const after = move?.nextLabel ?? at(status?.newStartAt)
  if (!before || !after) return null
  return (
    <div className="text-sm text-muted-foreground" data-testid="planner-reschedule-notice-move">
      <p>{t('planner.rescheduleNotice.before', { slot: before })}</p>
      <p>{t('planner.rescheduleNotice.after', { slot: after })}</p>
    </div>
  )
}

function ContactLine({ kind, value }: { kind: ContactKind; value: string | null | undefined }) {
  const { t } = useTranslation('workshop')
  const Icon = kind === 'phone' ? Phone : Mail
  const linkable = value && (kind === 'email' || hasPhoneDigits(value))
  return (
    <div className="flex min-h-11 min-w-0 items-center gap-2 text-sm" data-testid={`planner-reschedule-notice-contact-${kind}`}>
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      {linkable ? (
        <a href={contactHref(kind, value)} className="inline-flex min-h-11 min-w-0 items-center break-all text-primary underline">
          {value}
        </a>
      ) : (
        <span className="text-muted-foreground">{value || t(`planner.rescheduleNotice.missing.${kind}`)}</span>
      )}
    </div>
  )
}

export function RescheduleNoticeContact({ status }: { status?: RescheduleNoticeStatus }) {
  if (!status) return null
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1">
        <ContactLine kind="phone" value={status.phone} />
        <CustomerOtherPhones phones={status.further_phones} shown={[status.phone]} callable />
      </div>
      <ContactLine kind="email" value={status.email} />
    </div>
  )
}

/** Email, call or no notice. A blocked email says why right under its button. */
export function RescheduleNoticeChoices({
  emailBlock,
  busy,
  onChoose,
  onCall,
}: {
  emailBlock: RescheduleNoticeStatus['emailBlock']
  busy: boolean
  onChoose: (decision: RescheduleNoticeDecision) => void
  onCall: () => void
}) {
  const { t } = useTranslation('workshop')
  const reason = emailBlock ? t(`planner.rescheduleNotice.blocked.${emailBlock}`) : null
  return (
    <div className="flex flex-col gap-2">
      <Button
        className="min-h-11 justify-start"
        disabled={busy || reason !== null}
        aria-describedby={reason ? EMAIL_REASON_ID : undefined}
        data-testid="planner-reschedule-notice-EMAIL"
        onClick={() => onChoose('EMAIL')}
      >
        <Mail className="size-4" aria-hidden />
        {t('planner.rescheduleNotice.email')}
      </Button>
      <DisabledReason id={EMAIL_REASON_ID} reason={reason} />
      <Button
        variant="outline"
        className="min-h-11 justify-start"
        disabled={busy}
        data-testid="planner-reschedule-notice-PHONE"
        data-action-exempt="ui-state"
        onClick={onCall}
      >
        <Phone className="size-4" aria-hidden />
        {t('planner.rescheduleNotice.phone')}
      </Button>
      <Button
        variant="outline"
        className="min-h-11 justify-start"
        disabled={busy}
        data-testid="planner-reschedule-notice-NOT_NEEDED"
        onClick={() => onChoose('NOT_NEEDED')}
      >
        <BellOff className="size-4" aria-hidden />
        {t('planner.rescheduleNotice.notNeeded')}
      </Button>
    </div>
  )
}

/** After "Ich rufe an": only a reached customer closes the case. */
export function RescheduleNoticeCallResult({
  busy,
  onReached,
  onMissed,
}: {
  busy: boolean
  onReached: () => void
  onMissed: () => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <div className="flex flex-col gap-2">
      <Button className="min-h-11 justify-start" disabled={busy} data-testid="planner-reschedule-notice-reached" onClick={onReached}>
        <PhoneCall className="size-4" aria-hidden />
        {t('planner.rescheduleNotice.reached')}
      </Button>
      <Button
        variant="outline"
        className="min-h-11 justify-start"
        disabled={busy}
        data-testid="planner-reschedule-notice-missed"
        onClick={onMissed}
      >
        <PhoneMissed className="size-4" aria-hidden />
        {t('planner.rescheduleNotice.missed')}
      </Button>
    </div>
  )
}
