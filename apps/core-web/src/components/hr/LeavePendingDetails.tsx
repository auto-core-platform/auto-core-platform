import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { type LeaveRequest, useLeavePreview } from '@/api/hr'
import { formatIsoDateOnly, formatNumber } from '@/lib/format'
import { approxLeaveDays } from '@/lib/hr-leave-minutes'
import { concurrentAbsences } from './leave-pending-context'
import { findPlannedOrderConflicts, plannerLinkForDate } from './leave-planned-orders'
import type { EmployeeRemainingLeave } from './TeamLeaveRest'
import type { PendingLeaveContext } from './usePendingLeaveContext'

function Absences({ request, teamLeave }: { request: LeaveRequest; teamLeave: PendingLeaveContext['teamLeave'] }) {
  const { t } = useTranslation('hr')
  if (teamLeave.isError) return <p>{t('leave.pending.absencesFailed')}</p>
  if (!teamLeave.rows) return null
  const { approved, requested } = concurrentAbsences(request, teamLeave.rows)
  if (approved.length === 0 && requested.length === 0) return <p>{t('leave.pending.nobodyAway')}</p>
  return (
    <>
      {approved.length > 0 ? <p>{t('leave.pending.away', { names: approved.join(', ') })}</p> : null}
      {requested.length > 0 ? <p>{t('leave.pending.alsoRequested', { names: requested.join(', ') })}</p> : null}
    </>
  )
}

function PlannedOrders({ request, context }: { request: LeaveRequest; context: PendingLeaveContext }) {
  const { t } = useTranslation('hr')
  const { planner, timezone, severalSites } = context
  if (!planner) return null
  if (planner.isError) return <p>{t('leave.pending.ordersFailed')}</p>
  if (!planner.bookings || severalSites === undefined) return null
  const orders = findPlannedOrderConflicts(planner.bookings, request.employeeId, request.startOn, request.endOn, timezone)
  if (orders.length === 0) return <p>{t(severalSites ? 'leave.pending.noOrdersHere' : 'leave.pending.noOrders')}</p>
  return (
    <div>
      <p className='font-medium text-foreground'>{t(severalSites ? 'leave.pending.ordersHere' : 'leave.pending.orders', { count: orders.length })}</p>
      <ul>
        {orders.map((order) => (
          <li key={order.orderId}>
            <Link to={plannerLinkForDate(order.date)} className='inline-flex min-h-11 items-center underline underline-offset-4'>
              {t('leave.bookingSheet.plannedOrders.item', {
                orderNumber: order.orderNumber,
                date: formatIsoDateOnly(order.date),
                time: order.time,
              })}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * Open requests already reserve the balance, so today's remaining leave is the rest after approval. The employee
 * list only knows the current year; another year asks the preview, whose "before" figure includes the request.
 * Nothing is asked while the list still loads, else every row would send a preview on a cold page load.
 */
function useRestAfter(request: LeaveRequest, remaining: EmployeeRemainingLeave | undefined, employeesLoading: boolean) {
  const year = Number(request.startOn.slice(0, 4))
  const listed = remaining?.year === year ? remaining.minutes : undefined
  const preview = useLeavePreview(
    { employeeId: request.employeeId, startOn: request.startOn, endOn: request.endOn, dayPart: request.dayPart },
    request.leaveType === 'VACATION' && !employeesLoading && listed === undefined,
  )
  if (listed !== undefined) return { minutes: listed, isError: false }
  return {
    minutes: preview.data?.parts.find((part) => part.year === year)?.remainingBeforeMinutes,
    isError: preview.isError,
  }
}

function RestAfter({
  request,
  remaining,
  avgMinutes,
  employeesLoading,
}: {
  request: LeaveRequest
  remaining: EmployeeRemainingLeave | undefined
  avgMinutes: number
  employeesLoading: boolean
}) {
  const { t } = useTranslation('hr')
  const { minutes, isError } = useRestAfter(request, remaining, employeesLoading)
  if (request.leaveType !== 'VACATION') return null
  if (isError) return <p>{t('leave.pending.restFailed')}</p>
  if (minutes === undefined) return null
  const days = approxLeaveDays(minutes, avgMinutes)
  const amount =
    days === null
      ? t('leaveMinutes.min', { count: minutes })
      : t('leaveMinutes.days', { count: days, days: formatNumber(days, { maximumFractionDigits: 1 }) })
  return <p>{t('leave.pending.restAfter', { amount })}</p>
}

/** The facts under an open request: who else is away, planned orders, rest after approval. */
export function LeavePendingDetails({
  request,
  context,
  remaining,
  avgMinutes,
}: {
  request: LeaveRequest
  context: PendingLeaveContext
  remaining: EmployeeRemainingLeave | undefined
  avgMinutes: number
}) {
  return (
    <div className='space-y-0.5 break-words text-sm text-muted-foreground' data-testid={`leave-pending-details-${request.id}`}>
      <Absences request={request} teamLeave={context.teamLeave} />
      <PlannedOrders request={request} context={context} />
      <RestAfter request={request} remaining={remaining} avgMinutes={avgMinutes} employeesLoading={context.employeesLoading} />
    </div>
  )
}
