import { useTranslation } from 'react-i18next'

import type { RepairOrderDraft, RepairOrderParty } from '@/api/workshop-repair-order'
import { formatNumber } from '@/lib/format'

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-1">
      <h3 className="text-sm font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  )
}

function Party({ title, party }: { title: string; party: RepairOrderParty | null }) {
  if (!party) return null
  const address = [party.address_street, [party.address_zip, party.address_city].filter(Boolean).join(' ')]
  return (
    <Section title={title}>
      <p className="break-words text-sm">
        {[party.name, ...address, party.phone, party.email].filter(Boolean).join(', ')}
      </p>
    </Section>
  )
}

function Vehicle({ vehicle }: { vehicle: RepairOrderDraft['vehicle'] }) {
  const { t } = useTranslation('workshop')
  const facts = [
    `${vehicle.make} ${vehicle.model}`,
    vehicle.plate,
    vehicle.vin && t('repairOrder.vin', { value: vehicle.vin }),
    vehicle.mileage !== null && t('repairOrder.mileage', { value: formatNumber(vehicle.mileage) }),
  ]
  return (
    <Section title={t('repairOrder.vehicle')}>
      <p className="break-words text-sm">{facts.filter(Boolean).join(', ')}</p>
    </Section>
  )
}

/** What the customer signs for: who, which car and which tasks. */
export function RepairOrderSummary({ draft }: { draft: RepairOrderDraft }) {
  const { t } = useTranslation('workshop')
  return (
    <div className="space-y-3">
      <Party title={t('repairOrder.customer')} party={draft.customer} />
      <Party title={t('repairOrder.payer')} party={draft.payer} />
      <Vehicle vehicle={draft.vehicle} />
      <Section title={t('repairOrder.tasks')}>
        {draft.reportedIssue ? <p className="whitespace-pre-wrap break-words text-sm">{draft.reportedIssue}</p> : null}
        <ul className="list-disc pl-5 text-sm">
          {draft.tasks.map((task) => (
            <li key={task.id} className="break-words">
              {task.title}
            </li>
          ))}
        </ul>
      </Section>
    </div>
  )
}
