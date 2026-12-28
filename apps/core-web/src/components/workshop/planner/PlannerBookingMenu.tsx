import * as React from 'react'
import { MoreHorizontal } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { runAssignWorkshopOrderMechanic } from '@/features/actions/work-order-row-actions'
import { useAssignBoard, useWorkshopResources, type PlannerBooking } from '@/api/workshop'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { formatLocalDate } from '@/features/workshop/planner/planner-time'
import { PlannerMechanicContext } from './planner-mechanic-context'
import { PlannerRescheduleNoticeContext, rescheduleNoticeTarget } from './planner-reschedule-notice'
import { PlannerMoveAppointmentContext, isMovableBooking } from './planner-move-appointment'
import { buildContextMechanicOptions, useCanAssignPlannerMechanic } from './planner-mechanic-options'
import { isNoShow } from '@/features/workshop/no-show/no-show'
import { useNowMinute } from '@/pages/workshop/useNowMinute'

function formatMinutes(minutes: number) {
  const rounded = Math.round(minutes)
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, '0')}`
}

/** A missed appointment is not moved: the customer gets a new one. Reads the clock while the menu is open. */
function MoveEntryLabel({ booking }: { booking: PlannerBooking }) {
  const { t } = useTranslation('workshop')
  return isNoShow(booking, useNowMinute()) ? t('noShow.newAppointment') : t('planner.bookingMenu.move')
}

/** "…" menu of a planner card: change mechanic without leaving the planner, or open the order. */
export function PlannerBookingMenu({ booking }: { booking: PlannerBooking }) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const access = useAccess()
  const canAssign = useCanAssignPlannerMechanic(booking.status)
  const context = React.useContext(PlannerMechanicContext)
  const openRescheduleNotice = React.useContext(PlannerRescheduleNoticeContext)
  const openMove = React.useContext(PlannerMoveAppointmentContext)
  const assignBoard = useAssignBoard()
  const { data: resources } = useWorkshopResources()
  if (!context) return null

  const canInformCustomer =
    booking.customerNotInformed === true &&
    booking.status === 'SCHEDULED' &&
    openRescheduleNotice !== undefined && can(access, 'workshop.order.update')
  const date = formatLocalDate(new Date(booking.scheduledStartAt), context.timezone)
  const options = canAssign
    ? buildContextMechanicOptions(resources, context, date, {
        startAt: booking.scheduledStartAt,
        endAt: booking.scheduledEndAt,
      })
    : []
  const stop = (event: React.SyntheticEvent) => event.stopPropagation()
  const assign = (mechanicId: string | null) =>
    void runAssignWorkshopOrderMechanic(
      booking.orderId,
      mechanicId,
      booking.mechanicId,
      assignBoard.mutateAsync,
      t,
      { to: options.find((option) => option.id === mechanicId)?.name ?? null },
    )

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <span
          role="button"
          tabIndex={0}
          data-testid={`planner-booking-menu-${booking.orderId}`}
          aria-label={t('planner.bookingMenu.open', { orderNumber: booking.orderNumber })}
          aria-disabled={assignBoard.isPending || undefined}
          className="relative inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-accent before:absolute before:-inset-3 before:content-['']"
          onPointerDown={stop}
          onClick={stop}
          onKeyDown={stop}
        >
          <MoreHorizontal className="size-4" aria-hidden />
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="max-h-80 w-64 overflow-y-auto"
        // The portal bubbles through React to the card, which would open the order.
        onClick={stop}
        onPointerDown={stop}
        onKeyDown={stop}
      >
        <DropdownMenuItem
          className="min-h-11 md:min-h-0 pointer-coarse:min-h-11"
          onSelect={() => navigate(`/workshop/orders/${booking.orderId}`)}
        >
          {t('planner.bookingMenu.openOrder')}
        </DropdownMenuItem>
        {openMove && isMovableBooking(booking) && can(access, 'workshop.order.update') && (
          <DropdownMenuItem
            className="min-h-11 md:min-h-0 pointer-coarse:min-h-11"
            data-testid={`planner-move-appointment-${booking.orderId}`}
            onSelect={() => openMove(booking, context.timezone)}
          >
            <MoveEntryLabel booking={booking} />
          </DropdownMenuItem>
        )}
        {canInformCustomer && (
          <DropdownMenuItem
            className="min-h-11 md:min-h-0 pointer-coarse:min-h-11"
            data-testid={`planner-inform-customer-${booking.orderId}`}
            onSelect={() => openRescheduleNotice?.(rescheduleNoticeTarget(booking))}
          >
            {t('planner.bookingMenu.informCustomer')}
          </DropdownMenuItem>
        )}
        {canAssign && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t('planner.bookingMenu.changeMechanic')}</DropdownMenuLabel>
            {options.length === 0 && (
              <p className="px-2 py-1.5 text-sm text-muted-foreground">{t('planner.bookingMenu.noMechanics')}</p>
            )}
            {options.map((option) => (
              <DropdownMenuItem
                key={option.id}
                disabled={option.away || assignBoard.isPending}
                data-testid={`planner-mechanic-option-${option.id}`}
                className="min-h-11 flex-col items-start gap-0 md:min-h-0 pointer-coarse:min-h-11"
                onSelect={() => assign(option.id)}
              >
                <span className="font-medium">
                  {option.name}
                  {option.id === booking.mechanicId && ` ✓`}
                </span>
                <span className="text-xs text-muted-foreground">
                  {option.away
                    ? t('planner.bookingMenu.away')
                    : option.remainingMinutes === null
                      ? t('planner.bookingMenu.orders', { count: option.orderCount })
                      : t('planner.bookingMenu.free', {
                          hours: formatMinutes(option.remainingMinutes),
                          count: option.orderCount,
                        })}
                </span>
              </DropdownMenuItem>
            ))}
            {booking.mechanicId && (
              <DropdownMenuItem
                disabled={assignBoard.isPending}
                className="min-h-11 md:min-h-0 pointer-coarse:min-h-11"
                onSelect={() => assign(null)}
              >
                {t('planner.bookingMenu.unassign')}
              </DropdownMenuItem>
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
