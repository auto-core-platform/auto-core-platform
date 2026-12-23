import { useMemo, useState } from 'react'
import { AuditHistoryLink } from '@/components/audit/AuditHistoryLink'
import { OrderTimesEditor } from './OrderTimesEditor'
import { OrderMoveAppointment } from './OrderMoveAppointment'
import type { WorkshopOrderScheduleView } from '../hooks/useWorkshopOrderSchedule'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Phone, Clock, Key, MapPin, User } from 'lucide-react'
import { DocumentFactsBar, type DocumentFact } from '@/components/document/DocumentFactsBar'
import { DocumentHeader } from '@/components/document/DocumentHeader'
import { useWorkshopCheckIn } from '@/api/workshop-check-in'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useGenerateWorkshopPdf } from '@/api/workshop'
import { formatCurrency, formatDateShort, formatDateTime, formatOdometerKm } from '@/lib/format'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { InlineEditCommandPicker } from '@/components/inline-edit/InlineEditCommandPicker'
import type { InlineEditPickerOption } from '@/components/inline-edit/InlineEditCommandPicker'
import { StatusBadge } from '@/components/status/StatusBadge'
import { OrderStatusMenu } from './OrderStatusMenu'
import { OrderHandoverControl } from '@/components/workshop/OrderHandoverControl'
import { CatalogSourceBanner } from '@/components/workshop/CatalogSourceBanner'
import type { CatalogProviderOemConcern, WorkshopOrder } from '@/api/types'
import { isWorkshopOrderLockedStatus, isWorkshopTechAssignableStatus } from '@/features/actions/action-role-predicates'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createWorkshopOrderJobCardPdfAction } from '@/features/actions/work-order-row-actions'
import { workshopOrderToListRow } from '@/features/peek/WorkshopOrderPeekContent'
import type { CatalogSearchSession } from '@/features/workshop/catalog-source-copy'
import { formatVehicleLabel, joinLabelParts } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { VehicleIncompleteNotice } from '@/features/vehicle-incomplete/VehicleIncompleteNotice'
import { OrderOnlineRequestBadge } from './OrderOnlineRequestBadge'
import { OrderPickupField } from './OrderPickupField'
import { OrderCheckInOpenBadge } from './OrderCheckInOpenBadge'
import { OrderProgress } from './OrderProgress'
import { OrderNextStep } from './OrderNextStep'
import { OrderLoanerActions } from './OrderLoanerActions'
import { formatCustomerName } from '@/lib/format-customer-name'
import { OrderBillToField, OrderingCustomerLabel } from './OrderParties'

type WorkshopMechanicOption = {
  id: string
  name: string
}

function normalizePhone(phone: string) {
  return phone.replace(/[^\d+]/g, '')
}

function getCustomerName(order: WorkshopOrder, dealerStockLabel: string) {
  return order.customer ? formatCustomerName(order.customer) : dealerStockLabel
}

function getVehicleLabel(order: WorkshopOrder) {
  return formatVehicleLabel(order.vehicle)
}

function OrderTopBarCatalogBanners({
  catalogSearchSession,
  oemConcernCode,
}: {
  catalogSearchSession?: CatalogSearchSession
  oemConcernCode?: CatalogProviderOemConcern['code'] | null
}) {
  const parts = catalogSearchSession?.parts
  const labor = catalogSearchSession?.labor
  if (!parts && !labor) return null

  return (
    <div className='flex flex-wrap gap-2 pt-1'>
      {parts ? (
        <CatalogSourceBanner
          metadata={parts}
          oemConcernCode={oemConcernCode}
          compact
        />
      ) : null}
      {labor ? (
        <CatalogSourceBanner
          metadata={labor}
          oemConcernCode={oemConcernCode}
          compact
        />
      ) : null}
    </div>
  )
}

function OrderJobCardPdfButton({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const generatePdf = useGenerateWorkshopPdf()
  const [isPollingPdf, setIsPollingPdf] = useState(false)
  const access = useAccess()
  const jobCardPdfAction = useMemo(() => createWorkshopOrderJobCardPdfAction(t), [t])
  const listRow = useMemo(() => workshopOrderToListRow(order), [order])
  const runContext = useMemo(
    () => ({ navigate, generatePdf, t, onPdfPendingChange: setIsPollingPdf }),
    [generatePdf, navigate, t],
  )

  return (
    <RegistryActionButton
      action={jobCardPdfAction}
      record={listRow}
      runContext={runContext}
      access={access}
      loading={generatePdf.isPending || isPollingPdf}
      className="min-h-11"
    />
  )
}

export interface OrderTopBarProps {
  order: WorkshopOrder
  catalogSearchSession?: CatalogSearchSession
  oemConcernCode?: CatalogProviderOemConcern['code'] | null
  checkInHref?: string | null
  /** Opens the cancel confirmation of the page (status menu). */
  onRequestCancel: () => void
}

/**
 * Header of the work order: number and status, "Kunde · Fahrzeug · Kennzeichen", the order progress and only secondary
 * actions. The main action (check-in, then billing) sits in the footer. The breadcrumb trail comes from the page shell.
 */
export function OrderTopBar({ order, catalogSearchSession, oemConcernCode, checkInHref, onRequestCancel }: OrderTopBarProps) {
  const { t } = useTranslation('workshop')
  const customerName = getCustomerName(order, t('orderHeader.dealerStock'))
  const plate = order.vehicle.plate || t('orderHeader.noPlate')

  return (
    <DocumentHeader
      title={order.order_number ?? `#${order.id}`}
      badge={<OrderStatusMenu order={order} checkInHref={checkInHref ?? null} onRequestCancel={onRequestCancel} />}
      subtitle={
        <>
          {joinLabelParts([customerName, getVehicleLabel(order)]) ? `${joinLabelParts([customerName, getVehicleLabel(order)])} · ` : null}
          <span className='whitespace-nowrap' data-testid='order-header-plate'>{plate}</span>
        </>
      }
      nextStep={<OrderNextStep order={order} checkInHref={checkInHref ?? null} />}
      progress={<OrderProgress status={order.status} />}
      meta={
        <div className='flex min-w-0 flex-col gap-2 empty:hidden'>
          <OrderOnlineRequestBadge order={order} />
          <OrderCheckInOpenBadge orderId={order.id} checkInHref={checkInHref ?? null} />
          <OrderHandoverControl order={order} />
          {/* A booked loaner and its actions sit in the facts bar; the header only offers the booking. */}
          {order.loanerBooking ? null : <OrderLoanerActions order={order} customerName={customerName} />}
          <OrderTopBarCatalogBanners catalogSearchSession={catalogSearchSession} oemConcernCode={oemConcernCode} />
        </div>
      }
      actions={
        <>
          <OrderJobCardPdfButton order={order} />
          <AuditHistoryLink record='workshop_order' id={order.id} />
        </>
      }
    />
  )
}

/** Statuses from which the vehicle may be in the workshop, so the check-in time is worth asking for. */
const IN_HOUSE_STATUSES = ['INTAKE', 'IN_PROGRESS', 'COMPLETED', 'INVOICED']

/** Facts bar under the header: in the workshop since, pickup promised, loaner car. Only the facts the order has. */
export function OrderFactsBar({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const mayReadCheckIn = can(useAccess(), 'workshop.check_in.read')
  const { data: checkIn } = useWorkshopCheckIn(order.id, mayReadCheckIn && IN_HOUSE_STATUSES.includes(order.status))
  const arrivedAt = checkIn?.status === 'COMPLETED' ? checkIn.completed_at : null
  const loaner = order.loanerBooking
  const facts: DocumentFact[] = []
  if (arrivedAt) {
    facts.push({ id: 'in-house', label: t('orderHeader.facts.inHouseSince'), value: formatDateTime(arrivedAt), testId: 'order-in-house-since' })
  }
  if (order.pickup_promised_at) {
    facts.push({
      id: 'pickup',
      label: t('orderHeader.pickup.label'),
      value: formatDateTime(String(order.pickup_promised_at)),
      testId: 'order-pickup-meta',
    })
  }
  if (loaner) {
    facts.push({
      id: 'loaner',
      label: t('orderHeader.facts.loaner'),
      value: (
        <span className='inline-flex flex-wrap items-center gap-2'>
          <Link
            to={`${APP_ROUTE_PATHS.workshopLoanerVehicles}?vehicle=${loaner.loanerVehicleId}`}
            className='underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm'
          >
            {joinLabelParts([
              loaner.displayName,
              loaner.vehiclePlate,
              t('orderHeader.facts.loanerUntil', { date: formatDateShort(loaner.plannedTo) }),
            ])}
          </Link>
          <StatusBadge status={loaner.status} />
        </span>
      ),
      testId: 'order-loaner-fact',
    })
  }
  const loanerActions = loaner ? (
    <OrderLoanerActions order={order} customerName={getCustomerName(order, t('orderHeader.dealerStock'))} />
  ) : undefined
  return <DocumentFactsBar facts={facts} action={loanerActions} label={t('orderHeader.facts.label')} />
}

function PromisedTimeValue({
  schedule,
  notSet,
  ariaLabel,
}: {
  schedule: WorkshopOrderScheduleView
  notSet: string
  ariaLabel: string
}) {
  if (!schedule.canEdit) {
    return (
      <div className='font-medium flex flex-wrap items-center'>
        <Clock className='w-4 h-4 mr-1.5 text-muted-foreground' />
        {schedule.label}
        <OrderTimesEditor times={schedule.times} />
      </div>
    )
  }

  return (
    <div className='flex flex-wrap items-center'>
    <InlineEditCommandPicker
      value={schedule.currentDate}
      options={schedule.options}
      saveMode='server-confirmed'
      pending={schedule.pending}
      ariaLabel={ariaLabel}
      emptyText={notSet}
      leading={<Clock className='w-4 h-4 mr-1.5 text-muted-foreground' />}
      className='font-medium'
      testId='order-date-picker'
      onSave={schedule.save}
    />
    <OrderTimesEditor times={schedule.times} />
    {schedule.moveTarget ? <OrderMoveAppointment target={schedule.moveTarget} /> : null}
    </div>
  )
}

function AssignedTechField({
  assignedTechName,
  assignedTechId,
  mechanics,
  disabled,
  pending = false,
  unassignedLabel,
  ariaLabel,
  onAssignedTechChange,
}: {
  assignedTechName?: string | null
  assignedTechId?: string | null
  mechanics: WorkshopMechanicOption[]
  disabled: boolean
  pending?: boolean
  unassignedLabel: string
  ariaLabel: string
  onAssignedTechChange?: (mechanicId: string | null) => void
}) {
  if (!onAssignedTechChange) {
    return (
      <div className='font-medium flex items-center'>
        <User className='w-4 h-4 mr-1.5 text-muted-foreground' />
        {assignedTechName ?? unassignedLabel}
      </div>
    )
  }

  const options: InlineEditPickerOption[] = [
    { value: 'unassigned', label: unassignedLabel },
    ...mechanics.map((mechanic) => ({ value: mechanic.id, label: mechanic.name })),
  ]

  return (
    <InlineEditCommandPicker
      value={assignedTechId ?? 'unassigned'}
      options={options}
      saveMode='server-confirmed'
      pending={pending}
      disabled={disabled || pending}
      ariaLabel={ariaLabel}
      listLabel={ariaLabel}
      emptyText={unassignedLabel}
      leading={<User className='w-4 h-4 mr-1.5 text-muted-foreground' />}
      className='font-medium'
      testId='assigned-tech-select'
      onSave={(next) => onAssignedTechChange(next === 'unassigned' ? null : next)}
    />
  )
}

/** Callback number and approval limit given at intake; shown only when captured. */
function CallbackCommitments({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const limitCents = order.approval_limit_cents
  return (
    <>
      {order.callback_phone ? (
        <div>
          <div className='text-muted-foreground mb-1'>{t('orderHeader.callbackPhone')}</div>
          <a className='font-medium flex items-center min-h-11' href={`tel:${normalizePhone(order.callback_phone)}`}>
            <Phone className='w-4 h-4 mr-1.5 text-muted-foreground' />
            {order.callback_phone}
          </a>
        </div>
      ) : null}
      {typeof limitCents === 'number' ? (
        <div>
          <div className='text-muted-foreground mb-1'>{t('orderHeader.approvalLimit')}</div>
          <div className='font-medium'>{formatCurrency(limitCents / 100)}</div>
        </div>
      ) : null}
    </>
  )
}

export function CustomerVehicleInfo({
  order,
  assignedTechName,
  assignedTechId,
  mechanics = [],
  bayName,
  canAssignTech = false,
  isAssigningTech = false,
  onAssignedTechChange,
  schedule,
}: {
  order: WorkshopOrder
  assignedTechName?: string | null
  assignedTechId?: string | null
  mechanics?: WorkshopMechanicOption[]
  bayName?: string | null
  canAssignTech?: boolean
  isAssigningTech?: boolean
  onAssignedTechChange?: (mechanicId: string | null) => void
  schedule: WorkshopOrderScheduleView
}) {
  const { t } = useTranslation('workshop')
  const canAssign = canAssignTech && isWorkshopTechAssignableStatus(order.status)
  const customerName = getCustomerName(order, t('orderHeader.dealerStock'))
  const customerPhone = order.customer?.phone ?? ''
  const unassigned = t('orderHeader.unassigned')
  const notSet = t('orderHeader.notSet')
  const na = t('orderHeader.noPlate')
  const missing = t('placeholders.missing', { ns: 'common' })

  return (
    <>
      <Card>
        <CardHeader className='pb-3'>
          <CardTitle className='text-base font-semibold'>{t('orderHeader.orderInfo')}</CardTitle>
        </CardHeader>
        <CardContent className='space-y-4 text-sm'>
          <div className='grid grid-cols-1 gap-4'>
            <div>
              <div className='text-muted-foreground mb-1'>{t('orderHeader.assignedTech')}</div>
              <AssignedTechField
                assignedTechName={assignedTechName}
                assignedTechId={assignedTechId}
                mechanics={mechanics}
                disabled={!canAssign}
                pending={isAssigningTech}
                unassignedLabel={unassigned}
                ariaLabel={t('orderHeader.assignedTech')}
                onAssignedTechChange={onAssignedTechChange}
              />
            </div>
            <div>
              <div className='text-muted-foreground mb-1'>{t('orderHeader.bayLocation')}</div>
              <div className='font-medium flex items-center'>
                <MapPin className='w-4 h-4 mr-1.5 text-muted-foreground' />
                {bayName ?? unassigned}
              </div>
            </div>
            <div>
              <div className='text-muted-foreground mb-1'>{t('orderHeader.promisedTime')}</div>
              <PromisedTimeValue
                schedule={schedule}
                notSet={notSet}
                ariaLabel={t('orderHeader.promisedTime')}
              />
            </div>
            <div>
              <div className='text-muted-foreground mb-1'>{t('orderHeader.pickup.label')}</div>
              <OrderPickupField order={order} canEdit={!isWorkshopOrderLockedStatus(order.status)} />
            </div>
            <CallbackCommitments order={order} />
            <div>
              <div className='text-muted-foreground mb-1'>{t('orderHeader.keyTag')}</div>
              <div className='font-medium flex items-center'>
                <Key className='w-4 h-4 mr-1.5 text-muted-foreground' />
                {notSet}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className='pb-3'>
          <CardTitle className='text-base font-semibold'>{t('orderHeader.customerInfo')}</CardTitle>
        </CardHeader>
        <CardContent className='space-y-3 text-sm'>
          <div>
            <OrderingCustomerLabel order={order} />
            <div className='font-medium'>{customerName}</div>
            <div className='text-muted-foreground'>{order.customer?.email}</div>
          </div>
          <OrderBillToField order={order} />
          <div>
            <div className='text-muted-foreground'>{t('orderHeader.phone')}</div>
            <div className='font-medium'>{customerPhone || na}</div>
          </div>
          {customerPhone && (
            <Button variant='outline' size='sm' className='h-8' asChild>
              <a href={`tel:${normalizePhone(customerPhone)}`}>
                <Phone className='h-3.5 w-3.5 mr-1.5' />
                {t('orderHeader.callCustomer')}
              </a>
            </Button>
          )}
        </CardContent>
      </Card>

      <Card className='@container'>
        <CardHeader className='pb-3'>
          <CardTitle className='text-base font-semibold'>{t('orderHeader.vehicleInfo')}</CardTitle>
        </CardHeader>
        <CardContent className='space-y-3 text-sm'>
          <div className='font-medium'>{getVehicleLabel(order)}</div>
          <VehicleIncompleteNotice vehicle={order.vehicle} />
          <div className='grid grid-cols-1 gap-3 @min-[22rem]:grid-cols-2'>
            <div>
              <div className='text-muted-foreground'>{t('orderHeader.vin')}</div>
              <div className='font-medium'>{order.vehicle.vin || na}</div>
            </div>
            <div>
              <div className='text-muted-foreground'>{t('orderHeader.plate')}</div>
              <div className='font-medium'>{order.vehicle.plate || na}</div>
            </div>
            <div>
              <div className='text-muted-foreground'>{t('orderHeader.mileage')}</div>
              <div className='font-medium'>
                {typeof order.odometer === 'number' ? formatOdometerKm(order.odometer) : missing}
              </div>
            </div>
            <div>
              <div className='text-muted-foreground'>{t('orderHeader.fuel')}</div>
              <div className='font-medium'>
                {typeof order.fuel_level === 'number' ? `${order.fuel_level}%` : missing}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </>
  )
}
