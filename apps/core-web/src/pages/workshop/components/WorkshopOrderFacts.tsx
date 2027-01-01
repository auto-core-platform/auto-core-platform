import type { ReactNode } from 'react'
import { Phone } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { WorkshopOrder } from '@/api/types'
import { CustomerOtherPhones } from '@/components/customers/CustomerOtherPhones'
import { ResponsibleEmployeePicker, ResponsibleEmployeeText } from '@/components/employees/ResponsibleEmployeePicker'
import { InlineEditCommandPicker } from '@/components/inline-edit/InlineEditCommandPicker'
import { Button } from '@/components/ui/button'
import { ServiceAdvisorPaletteActions } from '@/components/workshop/ServiceAdvisorPaletteActions'
import { useChangeServiceAdvisor } from '@/components/workshop/use-change-service-advisor'
import { canUpdateWorkshopOrder, isWorkshopOrderLockedStatus, isWorkshopTechAssignableStatus } from '@/features/actions/action-role-predicates'
import { isServiceAdvisorLocked } from '@/features/actions/service-advisor-actions'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatCustomerName } from '@/lib/format-customer-name'
import { phoneDigits } from '@/lib/phone-digits'
import { cn } from '@/lib/utils'
import type { useWorkshopTechAssignment } from '../hooks/useWorkshopTechAssignment'
import { OrderIntakeValueField } from './OrderIntakeValueField'
import { getOrderBillTo } from './OrderParties'
import { OrderPartyChange } from './OrderPartyChange'
import { OrderPickupField } from './OrderPickupField'

const FACT_LINK =
  'rounded-sm underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

function Fact({ label, children, stands = false, testId }: { label: string; children: ReactNode; stands?: boolean; testId?: string }) {
  return (
    <div className="flex min-h-8 min-w-0 items-center gap-x-2" data-testid={testId}>
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className={cn('flex min-w-0 flex-wrap items-center gap-x-2 break-words font-medium', stands && 'font-semibold')}>{children}</dd>
    </div>
  )
}

/** A name that opens its record for members who may read it. */
function RecordLink({ to, allowed, children }: { to: string; allowed: boolean; children: ReactNode }) {
  return allowed ? <Link to={to} className={FACT_LINK}>{children}</Link> : <span>{children}</span>
}

function CallCustomer({ phone, testId = 'order-call-customer-link' }: { phone: string; testId?: string }) {
  const { t } = useTranslation('workshop')
  return (
    <Button variant="outline" size="sm" className="h-7 gap-1.5 px-2 max-md:h-11 max-md:px-3 pointer-coarse:h-11" asChild>
      <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} aria-label={t('orderPage.facts.call', { phone })} data-testid={testId}>
        <Phone className="size-3.5" aria-hidden="true" />
        {phone}
      </a>
    </Button>
  )
}

function CustomerFact({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const { customer } = order
  return (
    <Fact label={t('orderPage.facts.customer')} testId="order-fact-customer">
      {customer ? (
        <RecordLink to={APP_ROUTE_PATHS.customerDetail.replace(':id', customer.id)} allowed={can(access, 'customer.read')}>
          {formatCustomerName(customer)}
        </RecordLink>
      ) : (
        t('orderHeader.dealerStock')
      )}
      {customer?.phone ? <CallCustomer phone={customer.phone} /> : null}
      <CustomerOtherPhones phones={customer?.further_phones} shown={[customer?.phone]} callable />
      {customer ? <OrderPartyChange order={order} party="customer" /> : null}
    </Fact>
  )
}

/** The number to call back for this order, when it is not the customer's own: it wins over that one. */
function CallbackFact({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const phone = order.callback_phone?.trim()
  if (!phone || phoneDigits(phone) === phoneDigits(order.customer?.phone ?? '')) return null
  return (
    <Fact label={t('orderPage.facts.callback')} testId="order-fact-callback">
      <CallCustomer phone={phone} testId="order-callback-link" />
    </Fact>
  )
}

function VehicleFact({ order }: { order: WorkshopOrder }) {
  const { vehicle } = order
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const label = formatVehicleLabel(vehicle)
  const link = { to: APP_ROUTE_PATHS.vehicleDetail.replace(':id', vehicle.id), allowed: can(access, 'vehicle.read') }
  const plate = (
    <span className="whitespace-nowrap rounded border px-1.5 text-xs" data-testid="order-header-plate">
      {vehicle.plate || t('orderHeader.noPlate')}
    </span>
  )
  return (
    <Fact label={t('orderPage.facts.vehicle')} testId="order-fact-vehicle">
      {label ? <RecordLink {...link}>{label}</RecordLink> : null}
      {/* Without make and model the plate is what leads to the vehicle. */}
      <span className="inline-flex flex-wrap items-center gap-x-2">
        {label ? plate : <RecordLink {...link}>{plate}</RecordLink>}
        <OrderPartyChange order={order} party="vehicle" />
      </span>
    </Fact>
  )
}

function MechanicFact({ order, tech }: { order: WorkshopOrder; tech: ReturnType<typeof useWorkshopTechAssignment> }) {
  const { t } = useTranslation('workshop')
  const none = t('orderPage.facts.none')
  // No handler: this member may not assign (AUT-1854).
  const canAssign = tech.onAssignedTechChange !== undefined && isWorkshopTechAssignableStatus(order.status)
  return (
    <Fact label={t('orderPage.facts.mechanic')} testId="order-fact-mechanic">
      {canAssign ? (
        <InlineEditCommandPicker
          value={tech.assignedTechId ?? 'unassigned'}
          options={[
            { value: 'unassigned', label: t('orderHeader.unassigned') },
            ...tech.activeMechanics.map(({ id, name }) => ({ value: id, label: name })),
          ]}
          saveMode="server-confirmed"
          pending={tech.isAssigningTech}
          disabled={tech.isAssigningTech}
          ariaLabel={t('orderHeader.assignedTech')}
          listLabel={t('orderHeader.assignedTech')}
          emptyText={none}
          className="h-8 w-auto min-w-44 max-w-full gap-1 border-transparent bg-transparent px-1.5 -ml-1.5 font-medium shadow-none hover:border-input max-md:h-11 pointer-coarse:h-11"
          testId="assigned-tech-select"
          onSave={(next) => tech.onAssignedTechChange?.(next === 'unassigned' ? null : next)}
        />
      ) : (
        (tech.assignedTechName ?? none)
      )}
    </Fact>
  )
}

function advisorOf(order: WorkshopOrder) {
  return { id: order.service_advisor_id, name: order.service_advisor_name, active: order.service_advisor_active }
}

function AdvisorEditor({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const { change, isPending } = useChangeServiceAdvisor(order)
  return (
    <>
      <ResponsibleEmployeePicker
        person={advisorOf(order)}
        emptyText={t('orderPage.facts.none')}
        noneLabel={t('serviceAdvisor.none')}
        ariaLabel={t('serviceAdvisor.label')}
        pending={isPending}
        testId="service-advisor-select"
        onChange={change}
      />
      <ServiceAdvisorPaletteActions order={order} change={change} />
    </>
  )
}

/** AUT-4906: who looks after the customer. Once it can no longer change, only a set person shows. */
function AdvisorFact({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const locked = isServiceAdvisorLocked(order)
  if (locked && !order.service_advisor_id) return null
  return (
    <Fact label={t('serviceAdvisor.label')} testId="order-fact-service-advisor">
      {!locked && canUpdateWorkshopOrder(access) ? (
        <AdvisorEditor order={order} />
      ) : (
        <ResponsibleEmployeeText person={advisorOf(order)} emptyText={t('orderPage.facts.none')} />
      )}
    </Fact>
  )
}

/** Until when, where and by whom. A closed order shows only what was set: "offen" would ask for something. */
function WorkFacts({ order, tech, editable }: { order: WorkshopOrder; tech: ReturnType<typeof useWorkshopTechAssignment>; editable: boolean }) {
  const { t } = useTranslation('workshop')
  const shown = {
    ready: editable || Boolean(order.pickup_promised_at),
    bay: editable || Boolean(tech.assignedBayName),
    mechanic: editable || Boolean(tech.assignedTechName),
    advisor: editable || Boolean(order.service_advisor_id),
  }
  if (!Object.values(shown).some(Boolean)) return null
  return (
    <>
      <div className="basis-full max-md:hidden" aria-hidden="true" />
      {shown.ready ? (
        <Fact label={t('orderPage.facts.ready')} stands testId="order-pickup-meta">
          <OrderPickupField order={order} canEdit={editable} />
        </Fact>
      ) : null}
      {shown.bay ? <Fact label={t('orderPage.facts.bay')}>{tech.assignedBayName ?? t('orderPage.facts.none')}</Fact> : null}
      {shown.mechanic ? <MechanicFact order={order} tech={tech} /> : null}
      {shown.advisor ? <AdvisorFact order={order} /> : null}
    </>
  )
}

/** Who and which car, and below it until when, where and by whom: two rows that answer the phone question. */
export function WorkshopOrderFacts({ order, tech }: { order: WorkshopOrder; tech: ReturnType<typeof useWorkshopTechAssignment> }) {
  const { t } = useTranslation('workshop')
  const editable = !isWorkshopOrderLockedStatus(order.status)
  const billTo = getOrderBillTo(order)
  return (
    <div
      role="group"
      aria-label={t('orderHeader.facts.label')}
      data-testid="document-facts"
      className="rounded-lg border bg-card px-4 py-1.5 text-sm"
    >
      <dl className="flex flex-wrap items-center gap-x-8">
        <CustomerFact order={order} />
        <CallbackFact order={order} />
        <VehicleFact order={order} />
        <Fact label={t('orderPage.facts.odometer')}>
          <OrderIntakeValueField order={order} field="odometer" canEdit={editable} />
        </Fact>
        {editable || order.key_tag ? (
          <Fact label={t('orderHeader.keyTag')} testId="order-fact-key-tag">
            <OrderIntakeValueField order={order} field="keyTag" canEdit={editable} />
          </Fact>
        ) : null}
        {billTo ? <Fact label={t('orderPage.facts.billTo')} testId="order-fact-bill-to">{billTo.name}</Fact> : null}
        <WorkFacts order={order} tech={tech} editable={editable} />
      </dl>
    </div>
  )
}
