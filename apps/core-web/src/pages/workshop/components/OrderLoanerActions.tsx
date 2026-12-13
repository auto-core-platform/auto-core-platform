import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'

import { useLoanerBooking } from '@/api/loaner-vehicles'
import type { WorkshopOrder } from '@/api/types'
import { StatusBadge } from '@/components/status/StatusBadge'
import { LoanerHandOverBlockedNote } from './LoanerHandOverBlockedNote'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import {
  createLoanerBookingActions,
  loanerBookingActionId,
  toLoanerBookingActionBooking,
  type LoanerActionContext,
  type LoanerBookingActionDefinition,
} from '@/features/actions/loaner-actions'
import { requestLoanerReturn } from '@/features/actions/loaner-return-request'
import { RegistryActionButton, RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import { useActionAccess } from '@/features/actions/use-action-access'
import {
  createWorkOrderLoanerBookAction,
  toWorkOrderLoanerRecord,
  type WorkOrderLoanerActionContext,
} from '@/features/actions/work-order-loaner-actions'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDateShort } from '@/lib/format'
import { LoanerExtendDialog } from '../LoanerExtendDialog'
import { LoanerHandOverDialog } from '../LoanerHandOverDialog'
import { hasOpenLoanerAtClosing } from './OrderOpenLoanerNotice'
import { OrderLoanerBookDialog } from './OrderLoanerBookDialog'

type LoanerDialog = { kind: 'book' } | { kind: 'handOver' | 'extend'; bookingId: string } | null

function ExtendHost({ bookingId, onClose }: { bookingId: string; onClose: () => void }) {
  const { data } = useLoanerBooking(bookingId)
  return <LoanerExtendDialog booking={data ?? null} onClose={onClose} />
}

function BookedLoanerRow({
  loaner,
  customerName,
  definitions,
  context,
  hideReturn,
}: {
  loaner: NonNullable<WorkshopOrder['loanerBooking']>
  customerName: string
  definitions: LoanerBookingActionDefinition[]
  context: LoanerActionContext
  hideReturn: boolean
}) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const record = { id: loaner.loanerVehicleId, bookings: [toLoanerBookingActionBooking(loaner, customerName)] }
  const buttons = [
    { id: ENTITY_ACTION_IDS.loanerBookingHandOver, label: t('orderHeader.loanerHandOver') },
    { id: ENTITY_ACTION_IDS.loanerBookingExtend, label: t('orderHeader.loanerExtend') },
    // A finished order shows the return in its notice already.
    ...(hideReturn ? [] : [{ id: ENTITY_ACTION_IDS.loanerBookingReturn, label: t('orderHeader.loanerReturn') }]),
  ]

  return (
    <div className='flex min-w-0 flex-wrap items-center gap-2' data-testid='order-loaner-actions'>
      <Link
        to={`${APP_ROUTE_PATHS.workshopLoanerVehicles}?vehicle=${loaner.loanerVehicleId}`}
        className='inline-flex min-h-11 items-center gap-2 rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-muted'
      >
        <span>
          {t('orderHeader.loanerUntil', {
            label: loaner.vehiclePlate ?? loaner.displayName,
            date: formatDateShort(loaner.plannedTo),
          })}
        </span>
        <StatusBadge status={loaner.status} />
      </Link>
      <LoanerHandOverBlockedNote booking={loaner} />
      {buttons.map((button) => (
        <RegistryActionByIdButton
          key={button.id}
          definitions={definitions}
          actionId={loanerBookingActionId(button.id, loaner.id)}
          record={record}
          runContext={context}
          access={access}
          label={button.label}
          showIcon={false}
          className='min-h-11'
        />
      ))}
    </div>
  )
}

function LoanerDialogs({
  dialog,
  order,
  customerName,
  onClose,
}: {
  dialog: LoanerDialog
  order: WorkshopOrder
  customerName: string
  onClose: () => void
}) {
  const target =
    dialog?.kind === 'book' && order.customer_id
      ? {
          orderId: order.id,
          orderNumber: order.order_number ?? order.id,
          customerId: order.customer_id,
          customerName,
          schedule: order,
        }
      : null
  return (
    <>
      <OrderLoanerBookDialog target={target} onClose={onClose} />
      <LoanerHandOverDialog booking={dialog?.kind === 'handOver' && order.loanerBooking ? { id: dialog.bookingId, loanerVehicleId: order.loanerBooking.loanerVehicleId, plannedFrom: order.loanerBooking.plannedFrom } : null} onClose={onClose} />
      {dialog?.kind === 'extend' ? <ExtendHost bookingId={dialog.bookingId} onClose={onClose} /> : null}
    </>
  )
}

/**
 * Loaner of the work order in its header: book one (customer, order and period from the order), or hand over,
 * extend and return the booked one. Cmd+K runs the same actions through `?action=<id>`.
 */
export function OrderLoanerActions({ order, customerName }: { order: WorkshopOrder; customerName: string }) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const access = useActionAccess()
  const [dialog, setDialog] = useState<LoanerDialog>(null)
  const loaner = order.loanerBooking

  const bookAction = useMemo(() => createWorkOrderLoanerBookAction(t), [t])
  const bookingActions = useMemo(() => createLoanerBookingActions(t), [t])
  const bookRecord = toWorkOrderLoanerRecord(order)
  const bookContext: WorkOrderLoanerActionContext = { navigate, page: { book: () => setDialog({ kind: 'book' }) } }
  const bookingContext: LoanerActionContext = {
    navigate,
    page: {
      handOver: (bookingId) => setDialog({ kind: 'handOver', bookingId }),
      extend: (bookingId) => setDialog({ kind: 'extend', bookingId }),
      return: requestLoanerReturn,
    },
  }
  const bookingRecord = loaner
    ? { id: loaner.loanerVehicleId, bookings: [toLoanerBookingActionBooking(loaner, customerName)] }
    : null

  useRegistryActionParam([bookAction], bookRecord, bookContext, access)
  useRegistryActionParam(bookingActions, bookingRecord, bookingContext, access)

  return (
    <>
      {loaner ? (
        <BookedLoanerRow
          loaner={loaner}
          customerName={customerName}
          definitions={bookingActions}
          context={bookingContext}
          hideReturn={hasOpenLoanerAtClosing(order)}
        />
      ) : (
        <div>
          <RegistryActionButton
            action={bookAction}
            record={bookRecord}
            runContext={bookContext}
            access={access}
            label={t('orderHeader.loanerBook')}
            className='min-h-11'
          />
        </div>
      )}
      <LoanerDialogs dialog={dialog} order={order} customerName={customerName} onClose={() => setDialog(null)} />
    </>
  )
}
