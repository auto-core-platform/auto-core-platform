import { useTranslation } from 'react-i18next'
import type { AgentSupervisionTriageItem } from '@/api/agent-supervision-triage'
import { telHref } from '@/features/public-booking/BookingPhoneLink'

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 gap-1.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words font-medium text-foreground">{value}</dd>
    </div>
  )
}

/** Who a hint is about: customer, plate, order, loaner and the number to call. */
export function TriageSubject({ item }: { item: AgentSupervisionTriageItem }) {
  const { t } = useTranslation('agent')
  const subject = item.subject
  if (!subject) return null
  const none = t('approvals.subject.none')
  const loaner = [subject.loaner_name, subject.loaner_plate].filter(Boolean).join(' · ')

  return (
    <div className="space-y-1 text-sm" data-testid={`triage-subject-${item.entity_id}`}>
      <dl className="flex flex-wrap gap-x-4 gap-y-1">
        <Fact label={t('approvals.subject.customer')} value={subject.customer_name ?? none} />
        <Fact label={t('approvals.subject.plate')} value={subject.vehicle_plate ?? none} />
        <Fact label={t('approvals.subject.order')} value={subject.order_number ?? none} />
        {subject.other_site_name ? (
          <Fact label={t('approvals.subject.site')} value={subject.other_site_name} />
        ) : null}
        {loaner ? <Fact label={t('approvals.subject.loaner')} value={loaner} /> : null}
      </dl>
      {subject.customer_phone ? (
        <a
          href={telHref(subject.customer_phone)}
          className="inline-flex items-center font-medium text-primary underline pointer-coarse:min-h-11"
        >
          {subject.customer_phone}
        </a>
      ) : null}
    </div>
  )
}
