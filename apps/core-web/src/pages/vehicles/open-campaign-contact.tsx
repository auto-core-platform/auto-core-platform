import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { CustomerContactHintBadges } from '@/components/customers/CustomerContactHintBadges'
import { CustomerOtherPhones } from '@/components/customers/CustomerOtherPhones'
import { CustomerEmailCell, CustomerNameLink, CustomerPhoneCell } from '@/components/customers/customer-contact-cells'
import { Button } from '@/components/ui/button'
import { canCreateWorkshopEntry } from '@/features/actions/action-role-predicates'
import { buildPlannerCreateHref } from '@/features/workshop/planner/free-slots'
import type { OpenCampaignRow } from './open-campaign-planning'

/** Customer of the case with phone and e-mail; nothing for vehicles without a customer (the ownership badge says why). */
export function CampaignContact({ row }: { row: OpenCampaignRow }) {
  const { t } = useTranslation('vehicles')
  const customer = row.customer
  if (!customer) return null
  const emDash = t('shared.emDash')
  const doNotContact = row.customer_hint?.do_not_contact === true
  return (
    <div className='mt-1 flex flex-wrap items-center gap-x-4 gap-y-1' data-testid='open-campaign-contact'>
      <CustomerNameLink customerId={customer.id} name={customer.name} />
      <CustomerContactHintBadges hint={row.customer_hint} />
      <div className='flex items-center gap-1'>
        <CustomerPhoneCell
          phone={customer.phone}
          phoneConsentAllowed={customer.phone_consent_allowed}
          showNoCallBadge={!doNotContact}
          emDash={emDash}
        />
        {/* A consent covers the preferred number only; a safety recall needs none. */}
        <CustomerOtherPhones
          phones={customer.further_phones}
          shown={[customer.phone]}
          callable={row.type === 'RECALL' && customer.phone_consent_allowed}
        />
      </div>
      <CustomerEmailCell email={customer.email} linked={!doNotContact} emDash={emDash} />
    </div>
  )
}

/** A case still to be booked: open, no order yet, and a customer the appointment can be made for. */
function needsAppointment(row: OpenCampaignRow): boolean {
  return row.status === 'OPEN' && !row.workshop_order_id && Boolean(row.customer)
}

/** "Termin planen": the planner with vehicle and reason prefilled; saving adds the case as a task of the new order. */
export function CampaignPlanAppointment({ row, enabled }: { row: OpenCampaignRow; enabled: boolean }) {
  const { t } = useTranslation('vehicles')
  const canCreate = canCreateWorkshopEntry(useAccess())
  if (!enabled || !canCreate || !needsAppointment(row)) return null
  const href = buildPlannerCreateHref({
    vehicleId: row.vehicle.id,
    reason: [row.external_ref, row.title].filter(Boolean).join(' '),
    noticeId: row.id,
  })
  return (
    <Button asChild size='sm' className='min-h-11'>
      <Link to={href}>{t('dueRowActions.plan')}</Link>
    </Button>
  )
}
