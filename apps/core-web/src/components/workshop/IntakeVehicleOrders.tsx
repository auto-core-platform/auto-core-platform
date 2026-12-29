import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useCreateWorkshopTask, useVehicleOpenOrders, type VehicleOpenOrder } from '@/api/workshop'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { formatStatusLabel } from '@/lib/i18n/enum-labels'

type Props = {
  /** Empty renders nothing. */
  vehicleId: string
  /** The typed problem description, offered as a task of the open order. */
  problem: string
  allowAddTask: boolean
  onOpenOrder: (orderId: string) => void
}

function orderLineKey(order: VehicleOpenOrder) {
  if (order.status === 'COMPLETED') return order.activeSite ? 'done' : 'doneAt'
  return order.activeSite ? 'open' : 'openAt'
}

/** An appointment of the active site has its own take-over question (ScheduledOrderChoiceField). */
function isListed(order: VehicleOpenOrder) {
  return !(order.activeSite && order.status === 'SCHEDULED')
}

function AddTaskButton({ order, problem, onAdded }: { order: VehicleOpenOrder; problem: string; onAdded: () => void }) {
  const { t } = useTranslation('workshop')
  const createTask = useCreateWorkshopTask()
  const title = problem.trim()
  const reason = title ? undefined : t('orderIntake.vehicleOrders.addTaskReason')
  const reasonId = `intake-add-task-reason-${order.id}`

  async function addTask() {
    try {
      await createTask.mutateAsync({ orderId: order.id, title })
    } catch {
      toast.error(t('orderIntake.vehicleOrders.taskFailed'))
      return
    }
    toast.success(t('orderIntake.vehicleOrders.taskAdded', { orderNumber: order.orderNumber }))
    onAdded()
  }

  return (
    <div>
      <Button
        type="button"
        variant="outline"
        className="min-h-11"
        data-action-id={ENTITY_ACTION_IDS.workOrderAddTask}
        disabled={!title || createTask.isPending}
        aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
        onClick={() => void addTask()}
      >
        {t('orderIntake.vehicleOrders.addTask')}
      </Button>
      <DisabledReason
        id={reasonId}
        reason={reason}
        onClick={() => document.getElementById('order-intake-notes')?.focus()}
      />
    </div>
  )
}

function VehicleOrders({ vehicleId, problem, allowAddTask, onOpenOrder }: Props) {
  const { t } = useTranslation('workshop')
  const { t: tCommon } = useTranslation('common')
  const { data, isError, refetch } = useVehicleOpenOrders(vehicleId)
  const orders = (data?.orders ?? []).filter(isListed)
  const listRef = useRef<HTMLUListElement>(null)
  // The dialog body is long on a phone: bring the hint into view as soon as it has something to say.
  useEffect(() => {
    listRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [orders.length])
  if (isError) {
    return (
      <Alert>
        <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
          <span>{t('orderIntake.vehicleOrders.checkFailed')}</span>
          <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={() => void refetch()}>
            {tCommon('actions.retry')}
          </Button>
        </AlertDescription>
      </Alert>
    )
  }
  if (orders.length === 0) return null
  return (
    <ul ref={listRef} className="space-y-2" data-testid="intake-vehicle-orders">
      {orders.map((order) => (
        <li key={order.id}>
          <Alert>
            <AlertDescription className="flex flex-wrap items-start justify-between gap-2">
              <span className="min-h-11 content-center font-medium">
                {t(`orderIntake.vehicleOrders.${orderLineKey(order)}`, {
                  orderNumber: order.orderNumber,
                  status: formatStatusLabel(order.status),
                  site: order.siteName,
                })}
              </span>
              <div className="flex flex-wrap items-start gap-2">
                <Button type="button" variant="link" className="min-h-11" data-action-exempt="ui-state" onClick={() => onOpenOrder(order.id)}>
                  {t('orderIntake.vehicleOrders.view')}
                </Button>
                {allowAddTask && order.activeSite && order.status !== 'COMPLETED' ? (
                  <AddTaskButton order={order} problem={problem} onAdded={() => onOpenOrder(order.id)} />
                ) : null}
              </div>
            </AlertDescription>
          </Alert>
        </li>
      ))}
    </ul>
  )
}

/** AUT-4029: what is already open or unbilled for the picked vehicle, shown before anything is typed. Never blocks. */
export function IntakeVehicleOrders(props: Props) {
  if (!props.vehicleId) return null
  return <VehicleOrders key={props.vehicleId} {...props} />
}
