import { useMemo, useState } from 'react'
import { OrderTimesEditor } from './OrderTimesEditor'
import type { WorkshopOrderScheduleView } from '../hooks/useWorkshopOrderSchedule'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Phone, Clock, Key, MapPin, User } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import { useGenerateWorkshopPdf } from '@/api/workshop'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatCurrency, formatDateShort, formatDateTime, formatOdometerKm } from '@/lib/format'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { InlineEditCommandPicker } from '@/components/inline-edit/InlineEditCommandPicker'
import type { InlineEditPickerOption } from '@/components/inline-edit/InlineEditCommandPicker'
import { StatusBadge } from '@/components/status/StatusBadge'
import { CatalogSourceBanner } from '@/components/workshop/CatalogSourceBanner'
import type { CatalogProviderOemConcern, WorkshopOrder } from '@/api/types'
import { isWorkshopOrderLockedStatus, isWorkshopTechAssignableStatus } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createWorkshopOrderJobCardPdfAction } from '@/features/actions/work-order-row-actions'
import { workshopOrderToListRow } from '@/features/peek/WorkshopOrderPeekContent'
import type { CatalogSearchSession } from '@/features/workshop/catalog-source-copy'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { VehicleIncompleteNotice } from '@/features/vehicle-incomplete/VehicleIncompleteNotice'
import { OrderOnlineRequestBadge } from './OrderOnlineRequestBadge'
import { OrderPickupField } from './OrderPickupField'
import { OrderCheckInOpenBadge } from './OrderCheckInOpenBadge'
import { OrderBillToField, OrderingCustomerLabel } from './OrderParties'

type WorkshopMechanicOption = {
  id: string
  name: string
}

function normalizePhone(phone: string) {
  return phone.replace(/[^\d+]/g, '')
}

function getCustomerName(order: WorkshopOrder, dealerStockLabel: string) {
  if (!order.customer) return dealerStockLabel
  if (order.customer.type === 'COMPANY' && order.customer.company_name) {
    return order.customer.company_name
  }
  return `${order.customer.first_name} ${order.customer.last_name}`.trim()
}

function getVehicleLabel(order: WorkshopOrder) {
  return formatVehicleLabel(order.vehicle)
}

function OrderTopBarLoanerBadge({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const loaner = order.loanerBooking
  if (!loaner) return null

  return (
    <Link
      to={`${APP_ROUTE_PATHS.workshopLoanerVehicles}?vehicle=${loaner.loanerVehicleId}`}
      className='inline-flex items-center gap-2 rounded-md border border-info/30 bg-info/10 px-2.5 py-1 text-xs font-medium text-info hover:bg-info/15'
    >
      <span>
        {t('orderHeader.loanerUntil', {
          label: loaner.vehiclePlate ?? loaner.displayName,
          date: formatDateShort(loaner.plannedTo),
        })}
      </span>
      <StatusBadge status={loaner.status} />
    </Link>
  )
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
      label={t('orderHeader.printJobCard')}
      loading={generatePdf.isPending || isPollingPdf}
      className="min-h-11"
    />
  )
}

export interface OrderTopBarProps {
  order: WorkshopOrder
  assignedTechName?: string | null
  bayName?: string | null
  catalogSearchSession?: CatalogSearchSession
  oemConcernCode?: CatalogProviderOemConcern['code'] | null
  checkInHref?: string | null
  promisedLabel: string
}

export function OrderTopBar({
  order,
  assignedTechName,
  bayName,
  catalogSearchSession,
  oemConcernCode,
  checkInHref,
  promisedLabel,
}: OrderTopBarProps) {
  const { t } = useTranslation('workshop')
  const customerName = getCustomerName(order, t('orderHeader.dealerStock'))
  const vehicleLabel = getVehicleLabel(order)
  const plate = order.vehicle.plate || t('orderHeader.noPlate')
  const notSet = t('orderHeader.notSet')
  const isPromisedSet = Boolean(promisedLabel && promisedLabel !== notSet)
  const hasAnyMeta = isPromisedSet || Boolean(assignedTechName) || Boolean(bayName)

  return (
    <header>
      <Card className='mb-8'>
        <CardContent className='p-4 sm:p-5'>
          <div className='flex min-w-0 flex-col gap-4 lg:flex-row lg:items-start lg:justify-between'>
            <div className='min-w-0 space-y-3'>
              <div className='flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1'>
                <h1 className='min-w-0 break-words text-2xl font-semibold tracking-tight'>{order.order_number ?? `#${order.id}`}</h1>
                <StatusBadge className='shrink-0' status={order.status} />
              </div>
              <p className='min-w-0 break-words text-sm text-muted-foreground'>
                {customerName} · {vehicleLabel} · {plate}
              </p>
              <p className='min-w-0 break-words text-sm text-muted-foreground'>
                {hasAnyMeta
                  ? t('orderHeader.promisedMeta', {
                      promised: isPromisedSet ? promisedLabel : '—',
                      tech: assignedTechName ?? '—',
                      bay: bayName ?? '—',
                    })
                  : t('orderHeader.noScheduleOrAssignment')}
              </p>
              {order.pickup_promised_at ? (
                <p className='min-w-0 break-words text-sm font-medium' data-testid='order-pickup-meta'>
                  {t('orderHeader.pickup.meta', { when: formatDateTime(String(order.pickup_promised_at)) })}
                </p>
              ) : null}
              <OrderOnlineRequestBadge order={order} />
              <OrderCheckInOpenBadge orderId={order.id} enabled={Boolean(checkInHref)} />
              <OrderTopBarLoanerBadge order={order} />
              <OrderTopBarCatalogBanners
                catalogSearchSession={catalogSearchSession}
                oemConcernCode={oemConcernCode}
              />
            </div>

            <div className="flex flex-wrap gap-2">
              {checkInHref ? (
                <Button
                  variant="default"
                  className="min-h-11"
                  data-action-id={ENTITY_ACTION_IDS.workOrderCheckIn}
                  asChild
                >
                  <Link to={checkInHref} data-testid="workshop-order-check-in-link">
                    {t('orderHeader.startCheckIn')}
                  </Link>
                </Button>
              ) : null}
              <OrderJobCardPdfButton order={order} />
            </div>
          </div>
        </CardContent>
      </Card>
    </header>
  )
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
          <div className='grid grid-cols-1 sm:grid-cols-2 gap-4'>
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

      <Card>
        <CardHeader className='pb-3'>
          <CardTitle className='text-base font-semibold'>{t('orderHeader.vehicleInfo')}</CardTitle>
        </CardHeader>
        <CardContent className='space-y-3 text-sm'>
          <div className='font-medium'>{getVehicleLabel(order)}</div>
          <VehicleIncompleteNotice vehicle={order.vehicle} />
          <div className='grid grid-cols-1 sm:grid-cols-2 gap-3'>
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
