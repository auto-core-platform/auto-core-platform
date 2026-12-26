import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useCarAwayState, useUndoCarAway, type CarAwayState } from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { canUpdateWorkshopOrder } from '@/features/actions/action-role-predicates'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import {
  createWorkOrderCarAwayActions,
  type CarAwayStep,
  type WorkOrderCarAwayActionContext,
  type WorkOrderCarAwayActionRecord,
} from '@/features/actions/work-order-car-away-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'
import { formatCustomerName } from '@/lib/format-customer-name'
import { CarArrivalDialog } from './CarArrivalDialog'
import { CarAwayVisitList } from './CarAwayVisitList'
import { PlanNextVisitDialog } from './PlanNextVisitDialog'
import { TakeCarAwayDialog } from './TakeCarAwayDialog'

/** Statuses in which the block can show; a cancelled or merely planned order has no visits. */
const VISIT_STATUSES = ['IN_PROGRESS', 'INTAKE', 'COMPLETED', 'INVOICED']

/** An order in work offers the action; any other only shows the visits it has. */
function canShow(order: WorkshopOrder): boolean {
  if (!VISIT_STATUSES.includes(order.status)) return false
  return order.status === 'IN_PROGRESS' || Boolean(order.car_with_customer_since || order.has_car_visits)
}

function useOrderCarAway(order: WorkshopOrder) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const navigate = useNavigate()
  const [step, setStep] = useState<CarAwayStep | null>(null)
  const shown = canUpdateWorkshopOrder(access) && canShow(order)
  // Most orders never had a second visit: read only then, or when a dialog needs the loan car (no request otherwise).
  const reads = shown && Boolean(order.car_with_customer_since || order.has_car_visits || step)
  const { data: state } = useCarAwayState(order.id, reads)
  const undo = useUndoCarAway(order.id)
  const { mutate: undoAway } = undo
  const actions = useMemo(() => createWorkOrderCarAwayActions(t), [t])
  const since = state ? state.carWithCustomerSince : order.car_with_customer_since
  const record = useMemo<WorkOrderCarAwayActionRecord>(
    () => ({ orderId: order.id, orderStatus: order.status, carWithCustomerSince: since }),
    [order.id, order.status, since],
  )
  const runContext = useMemo<WorkOrderCarAwayActionContext>(
    () => ({
      navigate,
      page: {
        open: (next) => {
          if (next !== 'undo') {
            setStep(next)
            return
          }
          undoAway(undefined, {
            onSuccess: ({ bayRestored }) =>
              bayRestored ? toast.success(t('carAway.undone')) : toast.warning(t('carAway.undoneNoBay')),
            onError: (error) => toast.error(getErrorMessage(error, t('carAway.failed'))),
          })
        },
      },
    }),
    [navigate, t, undoAway],
  )
  useRegistryActionParam(actions, record, runContext, access)
  return { access, actions, record, runContext, state, step, since, shown, undoing: undo.isPending, close: () => setStep(null) }
}

function CarAwayStatus({ since, callCustomer }: { since: unknown; callCustomer: boolean }) {
  const { t } = useTranslation('workshop')
  return (
    <>
      {since ? (
        <p className="text-sm font-medium text-foreground" data-testid="order-car-with-customer">
          {t('carAway.mark', { when: formatDateTime(String(since)) })}
        </p>
      ) : null}
      {callCustomer ? (
        <p className="text-sm font-medium text-warning" data-testid="order-call-customer">
          {t('carAway.callCustomer')}
        </p>
      ) : null}
    </>
  )
}

/** The dialog of the current step; taking the car waits for the state, which knows about the loan car. */
function CarAwayStepDialog({
  order,
  step,
  state,
  onClose,
}: {
  order: WorkshopOrder
  step: CarAwayStep | null
  state: CarAwayState | undefined
  onClose: () => void
}) {
  if (step === 'plan') return <PlanNextVisitDialog orderId={order.id} customer={order.customer} onClose={onClose} />
  if (step === 'arrive') {
    const previous = state?.visits?.at(-1)?.leftOdometer ?? null
    return <CarArrivalDialog orderId={order.id} previousOdometer={previous} onClose={onClose} />
  }
  if (step !== 'take' || !state) return null
  const customerName = order.customer ? formatCustomerName(order.customer) : ''
  return <TakeCarAwayDialog orderId={order.id} customerName={customerName} loanerOut={state.loanerOut} onClose={onClose} />
}

/** Order header: "Auto beim Kunden", the steps around it and the order's visits (AUT-4621). */
export function OrderCarAway({ order }: { order: WorkshopOrder }) {
  const view = useOrderCarAway(order)
  const { state, record, since } = view
  if (!view.shown) return null
  const available = view.actions.filter((action) => action.isEnabled(record))
  const visits = state?.visits ?? []
  const nextVisit = (order.scheduledStartAt ?? order.scheduled_start_at) || null
  if (available.length === 0 && visits.length === 0) return null
  return (
    <div className="space-y-2" data-testid="order-car-away">
      <CarAwayStatus since={since} callCustomer={state?.callCustomer === true} />
      <div className="flex flex-wrap gap-2">
        {available.map((action) => (
          <RegistryActionButton
            key={action.id}
            action={action}
            record={record}
            runContext={view.runContext}
            access={view.access}
            variant="outline"
            className="min-h-11"
            loading={action.id.endsWith('carAwayUndo') && view.undoing}
          />
        ))}
      </div>
      <CarAwayVisitList visits={visits} nextVisit={nextVisit} />
      <CarAwayStepDialog order={order} step={view.step} state={state} onClose={view.close} />
    </div>
  )
}
