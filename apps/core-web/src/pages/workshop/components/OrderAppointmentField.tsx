import { useTranslation } from 'react-i18next'
import { InlineEditCommandPicker } from '@/components/inline-edit/InlineEditCommandPicker'
import { PlannerRescheduleNoticeDialog } from '@/components/workshop/planner/PlannerRescheduleNoticeDialog'
import type { WorkshopOrderScheduleView } from '../hooks/useWorkshopOrderSchedule'
import { OrderMoveAppointment } from './OrderMoveAppointment'
import { OrderTimesEditor } from './OrderTimesEditor'

/** Appointment of the order: day, times and "Termin verschieben". */
export function OrderAppointmentField({ schedule }: { schedule: WorkshopOrderScheduleView }) {
  const { t } = useTranslation('workshop')
  return (
    <div className="flex flex-wrap items-center">
      {schedule.canEdit ? (
        <InlineEditCommandPicker
          value={schedule.currentDate}
          options={schedule.options}
          saveMode="server-confirmed"
          pending={schedule.pending}
          ariaLabel={t('orderHeader.promisedTime')}
          emptyText={t('orderHeader.notSet')}
          className="font-medium"
          testId="order-date-picker"
          onSave={schedule.save}
        />
      ) : (
        schedule.label
      )}
      <OrderTimesEditor times={schedule.times} />
      {schedule.canEdit && schedule.moveTarget ? <OrderMoveAppointment target={schedule.moveTarget} /> : null}
      <PlannerRescheduleNoticeDialog target={schedule.notice} onClose={schedule.closeNotice} />
    </div>
  )
}
