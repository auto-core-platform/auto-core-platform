import { useContext } from 'react'
import { formatVehicleLabel, joinLabelParts } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import type { PlannerBooking } from '@/api/workshop'
import { Button } from '@/components/ui/button'
import { PopoverContent } from '@/components/ui/popover'
import { formatTimeInZone } from '@/lib/format'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { StatusBadge } from '@/components/status/StatusBadge'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { isNoShow } from '@/features/workshop/no-show/no-show'
import { useNowMinute } from '@/pages/workshop/useNowMinute'
import { PlannerMoveAppointmentContext, isMovableBooking } from './planner-move-appointment'
import { PlannerCancelPeekButton } from './PlannerCancelAppointment'

function PeekRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-right font-medium">{value}</dd>
    </div>
  )
}

type MoveProps = { booking: PlannerBooking; timezone: string }

function NewAppointmentButton({ orderId, onMove }: { orderId: string; onMove: () => void }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  if (!can(access, 'workshop.order.update')) return null
  return (
    <Button
      variant="outline"
      className="min-h-11 w-full"
      data-action-id={ENTITY_ACTION_IDS.workOrderReschedule}
      data-testid={`planner-peek-move-${orderId}`}
      onClick={onMove}
    >
      {t('noShow.newAppointment')}
    </Button>
  )
}

/** "Neuer Termin" for a no-show, where the planner offers to move the appointment. */
function PeekNewAppointment({ booking, timezone }: MoveProps) {
  const openMove = useContext(PlannerMoveAppointmentContext)
  if (!openMove || !isMovableBooking(booking)) return null
  return <NewAppointmentButton orderId={booking.orderId} onMove={() => openMove(booking, timezone)} />
}

/** Quick view of a planner card: who, what and when, with the explicit way into the order (AUT-2082). */
export function PlannerBookingPeek({ booking, timezone }: { booking: PlannerBooking; timezone: string }) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const noShow = isNoShow(booking, useNowMinute())
  const vehicle = formatVehicleLabel({ make: booking.vehicle.make, model: booking.vehicle.model })
  const rows = [
    { key: 'customer', label: t('planner.peek.customer'), value: booking.customer?.displayName },
    { key: 'vehicle', label: t('planner.peek.vehicle'), value: joinLabelParts([vehicle, booking.vehicle.plate]) },
    { key: 'issue', label: t('planner.peek.issue'), value: booking.reportedIssue },
    {
      key: 'time',
      label: t('planner.peek.time'),
      value: `${formatTimeInZone(booking.scheduledStartAt, timezone)}–${formatTimeInZone(booking.scheduledEndAt, timezone)}`,
    },
    { key: 'mechanic', label: t('planner.peek.mechanic'), value: booking.mechanicName },
  ]
  return (
    <PopoverContent
      data-testid={`planner-peek-${booking.orderId}`}
      className="w-72 max-w-[calc(100vw-2rem)] space-y-3 text-sm"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="font-semibold">{booking.orderNumber}</p>
        {noShow && <StatusBadge status="NO_SHOW" label={t('orderCard.noShow')} />}
      </div>
      <dl className="space-y-1">
        {rows.map((row) =>
          row.value ? <PeekRow key={row.key} label={row.label} value={row.value} /> : null,
        )}
      </dl>
      {noShow && <PeekNewAppointment booking={booking} timezone={timezone} />}
      <PlannerCancelPeekButton booking={booking} />
      <Button
        className="min-h-11 w-full"
        onClick={() => navigate(`/workshop/orders/${booking.orderId}`)}
        data-testid={`planner-peek-open-${booking.orderId}`}
      >
        {t('planner.peek.open')}
      </Button>
    </PopoverContent>
  )
}
