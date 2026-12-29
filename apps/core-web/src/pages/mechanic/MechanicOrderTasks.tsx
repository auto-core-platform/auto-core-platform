import { Link, Navigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import { useMechanicQueue, type MechanicQueueResponse } from '@/api/mechanic'
import { Button } from '@/components/ui/button'
import { PageLoader } from '@/components/ui/PageLoader'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { MECHANIC_ROUTE_PATHS } from '@/lib/app-route-paths'
import { findOwnOrderWork } from './mechanic-order'

function taskPath(taskId: string) {
  return MECHANIC_ROUTE_PATHS.taskDetail.replace(':taskId', encodeURIComponent(taskId))
}

function QueueLink() {
  const { t } = useTranslation('workshop')
  return (
    <Button asChild variant="outline" className="min-h-11 w-full sm:w-auto">
      <Link to={MECHANIC_ROUTE_PATHS.queue}>{t('mechanic.accessDenied.backToQueue')}</Link>
    </Button>
  )
}

function OrderWork({ response, orderId }: { response: MechanicQueueResponse; orderId: string }) {
  const { t } = useTranslation('workshop')
  const { tasks, planned, subject } = findOwnOrderWork(response, orderId)

  if (tasks.length === 1) return <Navigate to={taskPath(tasks[0].taskId)} replace />

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 p-4">
      <h1 className="break-words text-lg font-semibold">
        {subject ? t('mechanic.orderView.title', { orderNumber: subject.orderNumber }) : t('mechanic.orderView.fallbackTitle')}
      </h1>
      {subject ? (
        <p className="break-words text-muted-foreground">
          {subject.vehicle.plate ?? t('mechanic.queue.noPlate')} · {formatVehicleLabel(subject.vehicle)}
        </p>
      ) : null}
      {tasks.length > 0 ? (
        <ul className="divide-y rounded-xl border">
          {tasks.map((task) => (
            <li key={task.taskId}>
              <Link to={taskPath(task.taskId)} className="flex min-h-11 items-center justify-between gap-2 px-4 py-3">
                <span className="min-w-0 break-words font-medium">{task.taskTitle}</span>
                <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p>{planned ? t('mechanic.orderView.planned') : t('mechanic.orderView.noTask')}</p>
      )}
      {tasks.length === 0 && planned?.taskTitles.length ? (
        <p className="break-words text-muted-foreground">{planned.taskTitles.join(', ')}</p>
      ) : null}
      <QueueLink />
    </div>
  )
}

/** AUT-4036: an order link leads the mechanic to their tasks of that order. */
export function MechanicOrderTasks({ orderId }: { orderId: string }) {
  const { t } = useTranslation('workshop')
  const { data, isError, isFetching, refetch } = useMechanicQueue()
  // A cached queue without this order proves nothing while it is refreshed or when the refresh failed.
  const unproven = !data || findOwnOrderWork(data, orderId).tasks.length === 0

  if (isFetching && unproven) return <PageLoader />
  if (!data || (isError && unproven)) {
    return (
      <div className="mx-auto w-full max-w-2xl space-y-4 p-4">
        <p role="alert" className="text-destructive">{t('mechanic.orderView.loadError')}</p>
        <Button variant="outline" className="min-h-11 w-full sm:w-auto" data-action-exempt="ui-state" onClick={() => void refetch()}>
          {t('mechanic.queue.tryAgain')}
        </Button>
        <QueueLink />
      </div>
    )
  }
  return <OrderWork response={data} orderId={orderId} />
}
