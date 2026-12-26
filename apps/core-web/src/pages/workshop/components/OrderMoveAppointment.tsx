import * as React from 'react'
import { CalendarClock } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { PlannerRescheduleNoticeDialog } from '@/components/workshop/planner/PlannerRescheduleNoticeDialog'
import { toldTimeChanged, type RescheduleNoticeTarget } from '@/components/workshop/planner/planner-reschedule-notice'
import { MoveAppointmentDialog } from '@/components/workshop/reschedule/MoveAppointmentDialog'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionDialogParam } from '@/features/actions/use-action-dialog-param'
import type { MoveAppointmentTarget } from '@/features/workshop/reschedule/move-appointment'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'

const MOVE_ACTION_ID = `${ENTITY_ACTION_IDS.workOrderReschedule}.move`

/** "Termin verschieben" on the order page, followed by "Kunde informieren" when the start moved. */
export function OrderMoveAppointment({ target }: { target: MoveAppointmentTarget }) {
  const { t } = useTranslation('workshop')
  const { open, onOpenChange } = useActionDialogParam(MOVE_ACTION_ID)
  const [notice, setNotice] = React.useState<RescheduleNoticeTarget | null>(null)
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="ml-1 min-h-11"
        data-action-id={ENTITY_ACTION_IDS.workOrderReschedule}
        data-testid="order-move-trigger"
        onClick={() => onOpenChange(true)}
      >
        <CalendarClock className="mr-1 size-3.5" />
        {t('moveAppointment.title')}
      </Button>
      <MoveAppointmentDialog
        target={open ? target : null}
        timezone={DEFAULT_TIME_ZONE}
        onClose={() => onOpenChange(false)}
        onMoved={(moved, window, saved) => {
          const startMoved = Date.parse(window.startAt) !== Date.parse(moved.startIso)
          const told = { scheduledStartAt: moved.startIso, bringAt: moved.bring?.bringAt || undefined }
          if (startMoved && toldTimeChanged(told, saved) && moved.status === 'SCHEDULED' && moved.customerName) {
            setNotice({ orderId: moved.orderId, orderNumber: moved.orderNumber, customerName: moved.customerName })
          }
        }}
      />
      <PlannerRescheduleNoticeDialog target={notice} onClose={() => setNotice(null)} />
    </>
  )
}
