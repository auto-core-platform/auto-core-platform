import { TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { canOpenBackOfficeDetail } from '@/features/actions/action-role-predicates'
import { useAddNoticeTask, useVehicleNotices, type VehicleNotice } from '@/api/vehicle-notices'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import type { IntakeNoticeSelection } from '@/features/workshop/use-intake-notice-tasks'
import { getErrorMessage } from '@/lib/error-utils'
import {
  canAddNoticeTask,
  formatVehicleNoticeType,
  selectIntakeNotices,
} from '@/pages/vehicles/vehicle-notice-model'

type VehicleNoticeBannerProps = {
  vehicleId: string
  /** With an order, campaigns and recalls offer the quick action "add campaign task". */
  orderId?: string
  /** Before the order exists (intake): campaigns and recalls become tasks of the order that is created. */
  taskSelection?: IntakeNoticeSelection
  className?: string
}

function NoticeTaskAction({
  notice,
  orderId,
  vehicleId,
}: {
  notice: VehicleNotice
  orderId: string
  vehicleId: string
}) {
  const { t } = useTranslation('workshop')
  const addTask = useAddNoticeTask(vehicleId, orderId)

  if (notice.workshop_order_id === orderId) {
    return <span className='text-xs text-muted-foreground'>{t('vehicleNotices.taskAdded')}</span>
  }
  if (notice.workshop_order_id) {
    return <span className='text-xs text-muted-foreground'>{t('vehicleNotices.plannedElsewhere')}</span>
  }

  const run = async () => {
    try {
      await addTask.mutateAsync(notice.id)
      toast.success(t('vehicleNotices.taskAddedToast'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('vehicleNotices.taskFailed')))
    }
  }

  return (
    <Button size='sm' variant='outline' className='min-h-11' disabled={addTask.isPending} onClick={() => void run()}>
      {t('vehicleNotices.addTask')}
    </Button>
  )
}

function NoticeTaskCheckbox({ notice, selection }: { notice: VehicleNotice; selection: IntakeNoticeSelection }) {
  const { t } = useTranslation('workshop')
  return (
    <label className='flex min-h-11 cursor-pointer items-center gap-2 text-sm'>
      {/* The planner sheet gives every button 44px on phones; the label is the touch target here. */}
      <Checkbox
        style={{ minHeight: 0 }}
        checked={selection.isChecked(notice.id)}
        onCheckedChange={() => selection.onToggle(notice.id)}
      />
      {t('vehicleNotices.takeAsTask')}
    </label>
  )
}

/** Before the order exists, a case that is already planned names its order. */
function NoticePlannedOn({ notice }: { notice: VehicleNotice }) {
  const { t } = useTranslation('workshop')
  if (!notice.workshop_order_number || !canAddNoticeTask(notice)) return null
  return (
    <p className='text-xs text-muted-foreground'>
      {t('vehicleNotices.plannedOn', { orderNumber: notice.workshop_order_number })}
    </p>
  )
}

/**
 * Warning at intake, order creation and on the mechanic tablet: open campaigns, recalls and warnings
 * of the vehicle. Renders nothing while loading, on error or when the vehicle has none.
 */
export function VehicleNoticeBanner({ vehicleId, orderId, taskSelection, className }: VehicleNoticeBannerProps) {
  const { t } = useTranslation('workshop')
  const query = useVehicleNotices(vehicleId, 'OPEN')
  const notices = selectIntakeNotices(query.data?.data ?? [])
  // The endpoint is back-office only: a mechanic sees the warning without the button.
  const canAddTask = canOpenBackOfficeDetail(useAccess())

  if (notices.length === 0) {
    return null
  }

  return (
    <Alert variant='destructive' className={className} data-testid='vehicle-notice-banner'>
      <TriangleAlert className='h-4 w-4' aria-hidden='true' />
      <AlertTitle as='h3'>{t('vehicleNotices.title', { count: notices.length })}</AlertTitle>
      <ul className='mt-2 space-y-3 text-foreground'>
        {notices.map((notice) => (
          <li key={notice.id} className='space-y-1'>
            <div className='flex flex-wrap items-center gap-2'>
              <Badge variant='outline'>{formatVehicleNoticeType(notice.type)}</Badge>
              {notice.external_ref ? <span className='font-mono text-xs'>{notice.external_ref}</span> : null}
              <span className='break-words font-medium'>{notice.title}</span>
            </div>
            {notice.body ? <p className='whitespace-pre-wrap break-words text-muted-foreground'>{notice.body}</p> : null}
            {orderId && canAddTask && canAddNoticeTask(notice) ? (
              <NoticeTaskAction notice={notice} orderId={orderId} vehicleId={vehicleId} />
            ) : null}
            {taskSelection?.candidateIds.has(notice.id) ? (
              <NoticeTaskCheckbox notice={notice} selection={taskSelection} />
            ) : null}
            {taskSelection ? <NoticePlannedOn notice={notice} /> : null}
          </li>
        ))}
      </ul>
    </Alert>
  )
}
