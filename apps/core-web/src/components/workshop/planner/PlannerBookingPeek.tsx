import { formatVehicleLabel, joinLabelParts } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import type { PlannerBooking } from '@/api/workshop'
import { Button } from '@/components/ui/button'
import { PopoverContent } from '@/components/ui/popover'
import { formatTimeInZone } from '@/lib/format'

function PeekRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-right font-medium">{value}</dd>
    </div>
  )
}

/** Quick view of a planner card: who, what and when, with the explicit way into the order (AUT-2082). */
export function PlannerBookingPeek({ booking, timezone }: { booking: PlannerBooking; timezone: string }) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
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
      <p className="font-semibold">{booking.orderNumber}</p>
      <dl className="space-y-1">
        {rows.map((row) =>
          row.value ? <PeekRow key={row.key} label={row.label} value={row.value} /> : null,
        )}
      </dl>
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
