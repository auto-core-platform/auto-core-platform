import { AlertTriangle, BellOff, CheckCircle2, Handshake, Mail, Phone, PhoneOff, XCircle, Undo2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useWorkshopOrderCommunications } from '@/api/workshop-communications'
import type { WorkshopOrderCommunication } from '@/api/workshop-communications'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { formatDateTime } from '@/lib/format'
import { i18n } from '@/lib/i18n'
import type { TFunction } from 'i18next'

function channelSuffix(channel: string | null, t: TFunction<'workshop'>): string {
  if (!channel) return ''
  const label = t(`communicationTimeline.channel.${channel}`, { defaultValue: '' })
  return label ? t('communicationTimeline.channelSuffix', { label }) : ''
}

interface EstimateWording {
  nominative: string
  accusative: string
  dative: string
  genitive: string
}

function estimateWording(version: number | null, t: TFunction<'workshop'>): EstimateWording {
  const suffix =
    version === null
      ? ''
      : t('communicationTimeline.estimateVersionSuffix', { version })
  return {
    nominative: t('communicationTimeline.estimateNoun.nominative', { suffix }),
    accusative: t('communicationTimeline.estimateNoun.accusative', { suffix }),
    dative: t('communicationTimeline.estimateNoun.dative', { suffix }),
    genitive: t('communicationTimeline.estimateNoun.genitive', { suffix }),
  }
}

function describeReadyEmail(entry: WorkshopOrderCommunication, t: TFunction<'workshop'>): string {
  switch (entry.status) {
    case 'QUEUED':
    case 'SENT':
    case 'FAILED':
    case 'SUPPRESSED':
      return t(`communicationTimeline.readyEmail.${entry.status}`)
    default:
      return t('communicationTimeline.readyEmail.default')
  }
}

function describeRescheduleEmail(entry: WorkshopOrderCommunication, t: TFunction<'workshop'>): string {
  switch (entry.status) {
    case 'QUEUED':
    case 'SENT':
    case 'FAILED':
    case 'SUPPRESSED':
      return t(`communicationTimeline.rescheduleEmail.${entry.status}`)
    default:
      return t('communicationTimeline.rescheduleEmail.default')
  }
}

function describePickupDelayEmail(entry: WorkshopOrderCommunication, t: TFunction<'workshop'>): string {
  switch (entry.status) {
    case 'QUEUED':
    case 'SENT':
    case 'FAILED':
    case 'SUPPRESSED':
      return t(`communicationTimeline.pickupDelayEmail.${entry.status}`)
    default:
      return t('communicationTimeline.pickupDelayEmail.default')
  }
}

function describeAppointmentEmail(entry: WorkshopOrderCommunication, t: TFunction<'workshop'>): string {
  switch (entry.status) {
    case 'QUEUED':
      return t('communicationTimeline.appointmentEmail.QUEUED')
    case 'SENT':
      return t('communicationTimeline.appointmentEmail.SENT')
    case 'FAILED':
      return t('communicationTimeline.appointmentEmail.FAILED')
    case 'SUPPRESSED':
      return t('communicationTimeline.appointmentEmail.SUPPRESSED')
    default:
      return t('communicationTimeline.appointmentEmail.default')
  }
}

function describeEstimateEmail(
  entry: WorkshopOrderCommunication,
  wording: EstimateWording,
  t: TFunction<'workshop'>,
): string {
  const status = entry.status
  if (status === 'QUEUED' || status === 'SENT' || status === 'FAILED' || status === 'SUPPRESSED') {
    return t(`communicationTimeline.estimateEmail.${status}`, {
      nominative: wording.nominative,
      dative: wording.dative,
    })
  }
  return t('communicationTimeline.estimateEmail.default', { nominative: wording.nominative })
}

function describeHandover(
  entry: WorkshopOrderCommunication,
  wording: EstimateWording,
  t: TFunction<'workshop'>,
): string {
  return entry.actor_name
    ? t('communicationTimeline.handover.by', { nominative: wording.nominative, actor: entry.actor_name })
    : t('communicationTimeline.handover.plain', { nominative: wording.nominative })
}

function describeApprovalEntry(
  entry: WorkshopOrderCommunication,
  wording: EstimateWording,
  t: TFunction<'workshop'>,
): string {
  const approved = entry.decision === 'APPROVED'
  const channel = channelSuffix(entry.channel, t)
  if (entry.channel === null || entry.channel === 'LINK') {
    return approved
      ? t('communicationTimeline.approval.linkApproved', { accusative: wording.accusative })
      : t('communicationTimeline.approval.linkDeclined', { accusative: wording.accusative })
  }
  if (entry.without_send) {
    return t(`communicationTimeline.approval.phoneApproved`, {
      name: entry.customer_name ?? '',
      genitive: wording.genitive,
      channel,
    })
  }
  if (entry.customer_name) {
    return t(`communicationTimeline.approval.${approved ? 'counterApproved' : 'counterDeclined'}`, {
      name: entry.customer_name,
      accusative: wording.accusative,
    })
  }
  return approved
    ? t('communicationTimeline.approval.advisorApproved', {
        genitive: wording.genitive,
        channel,
      })
    : t('communicationTimeline.approval.advisorDeclined', {
        genitive: wording.genitive,
        channel,
      })
}

function describeOverrunNotice(
  entry: WorkshopOrderCommunication,
  wording: EstimateWording,
  t: TFunction<'workshop'>,
): string {
  return t('communicationTimeline.overrunNotice', {
    dative: wording.dative,
    channel: channelSuffix(entry.channel, t),
  })
}

function describeConfirmationEmail(
  entry: WorkshopOrderCommunication,
  wording: EstimateWording,
  t: TFunction<'workshop'>,
): string {
  const status = entry.status
  if (status === 'QUEUED' || status === 'SENT' || status === 'FAILED' || status === 'SUPPRESSED') {
    return t(`communicationTimeline.confirmationEmail.${status}`, { dative: wording.dative })
  }
  return t('communicationTimeline.confirmationEmail.default', { dative: wording.dative })
}

function describeByActor(
  entry: WorkshopOrderCommunication,
  key: 'readyPhone' | 'customerReached' | 'customerNotReached' | 'reschedulePhone' | 'rescheduleNotNeeded',
  t: TFunction<'workshop'>,
): string {
  return entry.actor_name
    ? t(`communicationTimeline.${key}.by`, { actor: entry.actor_name })
    : t(`communicationTimeline.${key}.plain`)
}

/** One line per timeline entry, in the advisor's voice. */
export function describeCommunication(entry: WorkshopOrderCommunication): string {
  const t = i18n.getFixedT(i18n.language, 'workshop')
  const wording = estimateWording(entry.version, t)
  switch (entry.kind) {
    case 'READY_EMAIL':
      return describeReadyEmail(entry, t)
    case 'APPOINTMENT_CONFIRMATION_EMAIL':
      return describeAppointmentEmail(entry, t)
    case 'READY_PHONE':
      return describeByActor(entry, 'readyPhone', t)
    case 'CUSTOMER_REACHED':
      return describeByActor(entry, 'customerReached', t)
    case 'CUSTOMER_NOT_REACHED':
      return describeByActor(entry, 'customerNotReached', t)
    case 'PICKUP_DELAY_EMAIL':
      return describePickupDelayEmail(entry, t)
    case 'RESCHEDULE_EMAIL':
      return describeRescheduleEmail(entry, t)
    case 'RESCHEDULE_PHONE':
      return describeByActor(entry, 'reschedulePhone', t)
    case 'RESCHEDULE_NOT_NEEDED':
      return describeByActor(entry, 'rescheduleNotNeeded', t)
    case 'ESTIMATE_EMAIL':
      return describeEstimateEmail(entry, wording, t)
    case 'ESTIMATE_HANDOVER':
      return describeHandover(entry, wording, t)
    case 'ESTIMATE_APPROVAL':
      return describeApprovalEntry(entry, wording, t)
    case 'ESTIMATE_APPROVAL_REVOKED':
      return entry.actor_name
        ? t('communicationTimeline.approval.revokedBy', { dative: wording.dative, actor: entry.actor_name })
        : t('communicationTimeline.approval.revoked', { dative: wording.dative })
    case 'ESTIMATE_CONFIRMATION_EMAIL':
      return describeConfirmationEmail(entry, wording, t)
    case 'ESTIMATE_CONFIRMATION_SKIPPED':
      return t('communicationTimeline.confirmationSkipped', { dative: wording.dative })
    case 'OVERRUN_DETECTED':
      return t('communicationTimeline.overrunDetected', { dative: wording.dative })
    case 'OVERRUN_NOTIFICATION':
      return describeOverrunNotice(entry, wording, t)
  }
}

const MUTED_ICON_CLASS = 'mt-0.5 h-4 w-4 shrink-0 text-muted-foreground'

/** Icon and tone per entry kind; an approval takes its icon from the decision instead. */
const KIND_ICONS: Partial<Record<WorkshopOrderCommunication['kind'], { Icon: LucideIcon; className: string }>> = {
  ESTIMATE_APPROVAL_REVOKED: { Icon: Undo2, className: MUTED_ICON_CLASS },
  ESTIMATE_HANDOVER: { Icon: Handshake, className: MUTED_ICON_CLASS },
  RESCHEDULE_NOT_NEEDED: { Icon: BellOff, className: MUTED_ICON_CLASS },
  READY_PHONE: { Icon: Phone, className: MUTED_ICON_CLASS },
  RESCHEDULE_PHONE: { Icon: Phone, className: MUTED_ICON_CLASS },
  CUSTOMER_REACHED: { Icon: Phone, className: MUTED_ICON_CLASS },
  CUSTOMER_NOT_REACHED: { Icon: PhoneOff, className: MUTED_ICON_CLASS },
  PICKUP_DELAY_EMAIL: { Icon: Mail, className: MUTED_ICON_CLASS },
  ESTIMATE_EMAIL: { Icon: Mail, className: MUTED_ICON_CLASS },
  READY_EMAIL: { Icon: Mail, className: MUTED_ICON_CLASS },
  APPOINTMENT_CONFIRMATION_EMAIL: { Icon: Mail, className: MUTED_ICON_CLASS },
  RESCHEDULE_EMAIL: { Icon: Mail, className: MUTED_ICON_CLASS },
  ESTIMATE_CONFIRMATION_EMAIL: { Icon: Mail, className: MUTED_ICON_CLASS },
  ESTIMATE_CONFIRMATION_SKIPPED: { Icon: AlertTriangle, className: 'mt-0.5 h-4 w-4 shrink-0 text-warning' },
  OVERRUN_DETECTED: { Icon: AlertTriangle, className: 'mt-0.5 h-4 w-4 shrink-0 text-warning' },
  OVERRUN_NOTIFICATION: { Icon: AlertTriangle, className: 'mt-0.5 h-4 w-4 shrink-0 text-warning' },
}

function TimelineIcon({ entry }: { entry: WorkshopOrderCommunication }) {
  const byKind = KIND_ICONS[entry.kind]
  if (byKind) return <byKind.Icon className={byKind.className} aria-hidden="true" />
  return entry.decision === 'APPROVED' ? (
    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
  ) : (
    <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
  )
}

/** What the customer side of the order has seen and decided: estimate emails, decisions and overrun entries, newest first. */
export function WorkshopCommunicationTimeline({ orderId }: { orderId: string }) {
  const { t } = useTranslation('workshop')
  const query = useWorkshopOrderCommunications(orderId)

  return (
    <Card data-testid="workshop-communication-timeline">
      <CardHeader>
        <CardTitle className="text-base font-semibold">{t('communicationTimeline.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        {query.isPending ? (
          <div role="status" aria-busy="true" className="space-y-3">
            <span className="sr-only">{t('communicationTimeline.loading')}</span>
            {Array.from({ length: 3 }, (_, index) => (
              <Skeleton key={index} className="h-10 w-full" />
            ))}
          </div>
        ) : query.isError ? (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle as="h3">{t('communicationTimeline.loadErrorTitle')}</AlertTitle>
            <AlertDescription>
              <Button variant="outline" size="sm" className="mt-2" onClick={() => void query.refetch()}>
                {t('communicationTimeline.retry')}
              </Button>
            </AlertDescription>
          </Alert>
        ) : query.data.length === 0 ? (
          <Empty className="gap-2 p-2 md:p-2">
            <EmptyDescription>{t('communicationTimeline.empty')}</EmptyDescription>
          </Empty>
        ) : (
          <ol className="space-y-3">
            {query.data.map((entry) => (
              <li key={`${entry.kind}-${entry.id}`} className="flex gap-3">
                <TimelineIcon entry={entry} />
                <div className="min-w-0">
                  <p className="text-sm">{describeCommunication(entry)}</p>
                  <time className="text-xs text-muted-foreground" dateTime={entry.occurred_at}>
                    {formatDateTime(entry.occurred_at)}
                  </time>
                </div>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  )
}
