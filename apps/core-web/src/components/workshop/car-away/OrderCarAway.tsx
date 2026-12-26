import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useCarAwayState, useUndoCarAway } from '@/api/workshop'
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

/** Statuses in which an order can have visits; others never ask the server. */
const VISIT_STATUSES = ['IN_PROGRESS', 'INTAKE', 'COMPLETED', 'INVOICED']

function useOrderCarAway(order: WorkshopOrder) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const navigate = useNavigate()
  const [step, setStep] = useState<CarAwayStep | null>(null)
  const shown = canUpdateWorkshopOrder(access) && VISIT_STATUSES.includes(order.status)
  const { data: state } = useCarAwayState(order.id, shown)
  const undo = useUndoCarAway(order.id)
  const { mutate: undoAway } = undo
  const actions = useMemo(() => createWorkOrderCarAwayActions(t), [t])
  const since = state?.carWithCustomerSince ?? order.car_with_customer_since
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

/** Order header: "Auto beim Kunden", the steps around it and the order's visits (AUT-4621). */
export function OrderCarAway({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const view = useOrderCarAway(order)
  const { state, record, since, step, close } = view
  if (!view.shown || !state?.visits) return null
  const available = view.actions.filter((action) => action.isEnabled(record))
  const lastOdometer = state.visits.at(-1)?.leftOdometer ?? null
  const nextVisit = (order.scheduledStartAt ?? order.scheduled_start_at) || null
  if (available.length === 0 && state.visits.length === 0) return null
  return (
    <div className="space-y-2" data-testid="order-car-away">
      {since ? (
        <p className="text-sm font-medium text-foreground" data-testid="order-car-with-customer">
          {t('carAway.mark', { when: formatDateTime(String(since)) })}
        </p>
      ) : null}
      {state.callCustomer ? (
        <p className="text-sm font-medium text-warning" data-testid="order-call-customer">
          {t('carAway.callCustomer')}
        </p>
      ) : null}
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
      <CarAwayVisitList visits={state.visits} nextVisit={since ? nextVisit : null} />
      {step === 'take' ? (
        <TakeCarAwayDialog
          orderId={order.id}
          customerName={order.customer ? formatCustomerName(order.customer) : ''}
          loanerOut={state.loanerOut}
          onClose={close}
        />
      ) : null}
      {step === 'arrive' ? <CarArrivalDialog orderId={order.id} previousOdometer={lastOdometer} onClose={close} /> : null}
      {step === 'plan' ? <PlanNextVisitDialog orderId={order.id} onClose={close} /> : null}
    </div>
  )
}
