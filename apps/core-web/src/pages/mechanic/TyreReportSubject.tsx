import { useTranslation } from 'react-i18next'
import { useMechanicQueue, useMechanicTaskDetail } from '@/api/mechanic'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { findOwnOrderWork } from './mechanic-order'

/** Mechanics may not read the order, so car and number come from their own task or queue. */
function useSubject(orderId: string, taskId: string | null) {
  const task = useMechanicTaskDetail(taskId ?? '').data
  const queue = useMechanicQueue({ enabled: !taskId }).data
  if (taskId) return task?.orderId === orderId ? task : null
  return queue ? findOwnOrderWork(queue, orderId).subject : null
}

export function TyreReportSubject({ orderId, taskId }: { orderId: string; taskId: string | null }) {
  const { t } = useTranslation('workshop')
  const subject = useSubject(orderId, taskId)
  if (!subject) return null
  return (
    <div className="break-words" data-testid="tyre-report-subject">
      <p className="text-lg font-semibold">{subject.vehicle.plate ?? t('mechanic.queue.noPlate')}</p>
      <p className="text-sm text-muted-foreground">
        {formatVehicleLabel(subject.vehicle)} · {t('mechanic.orderView.title', { orderNumber: subject.orderNumber })}
      </p>
    </div>
  )
}
