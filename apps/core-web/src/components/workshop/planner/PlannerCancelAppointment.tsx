import { useContext, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlannerBooking } from '@/api/workshop'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { isNoShow } from '@/features/workshop/no-show/no-show'
import { useNowMinute } from '@/pages/workshop/useNowMinute'
import {
  PlannerCancelAppointmentContext,
  canCancelAppointments,
  isUnacceptedAppointment,
} from './planner-cancel-appointment'

type CardProps = { booking: PlannerBooking }
type EntryProps = CardProps & { onCancel: () => void }

/** Renders the entry only where "Termin absagen" applies; permissions are read for such cards alone. */
function CancelEntry({ booking, entry: Entry }: CardProps & { entry: (props: EntryProps) => ReactNode }) {
  const open = useContext(PlannerCancelAppointmentContext)
  if (!open || !isUnacceptedAppointment(booking)) return null
  return <AllowedCancelEntry booking={booking} entry={Entry} open={open} />
}

function AllowedCancelEntry({
  booking,
  entry: Entry,
  open,
}: CardProps & { entry: (props: EntryProps) => ReactNode; open: (booking: PlannerBooking, noShow: boolean) => void }) {
  const access = useAccess()
  const noShow = isNoShow(booking, useNowMinute())
  if (!canCancelAppointments(access)) return null
  return <Entry booking={booking} onCancel={() => open(booking, noShow)} />
}

function MenuItem({ booking, onCancel }: EntryProps) {
  const { t } = useTranslation('workshop')
  return (
    <DropdownMenuItem
      className="min-h-11 md:min-h-0 pointer-coarse:min-h-11"
      data-action-id={ENTITY_ACTION_IDS.workOrderCancel}
      data-testid={`planner-cancel-appointment-${booking.orderId}`}
      onSelect={onCancel}
    >
      {t('planner.bookingMenu.cancelAppointment')}
    </DropdownMenuItem>
  )
}

function PeekButton({ booking, onCancel }: EntryProps) {
  const { t } = useTranslation('workshop')
  return (
    <Button
      variant="outline"
      className="min-h-11 w-full"
      data-action-id={ENTITY_ACTION_IDS.workOrderCancel}
      data-testid={`planner-peek-cancel-${booking.orderId}`}
      onClick={onCancel}
    >
      {t('planner.bookingMenu.cancelAppointment')}
    </Button>
  )
}

export function PlannerCancelMenuItem({ booking }: CardProps) {
  return <CancelEntry booking={booking} entry={MenuItem} />
}

export function PlannerCancelPeekButton({ booking }: CardProps) {
  return <CancelEntry booking={booking} entry={PeekButton} />
}
