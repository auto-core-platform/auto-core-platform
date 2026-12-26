import { useTranslation } from 'react-i18next'
import { useWorkshopResources } from '@/api/workshop'
import { BringTimeFields } from '@/components/workshop/bring-time/BringTimeFields'
import { DateField } from '@/components/ui/date-field'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TimeField } from '@/components/ui/time-field'
import { useCanAssignPlannerMechanic } from '@/components/workshop/planner/planner-mechanic-options'
import { moveDurationOptions, moveWindow, type MoveAppointmentTarget } from '@/features/workshop/reschedule/move-appointment'
import type { MoveAppointmentForm } from './useMoveAppointment'

const NONE = 'none'

function DurationField({ form, currentMinutes }: { form: MoveAppointmentForm; currentMinutes: number }) {
  const { t } = useTranslation('workshop')
  const label = (minutes: number) => {
    const hours = Math.floor(minutes / 60)
    const rest = minutes % 60
    if (hours === 0) return t('planner.createSheet.durationMinutes', { minutes: rest })
    if (rest === 0) return t('planner.createSheet.durationHours', { hours })
    return t('moveAppointment.durationMixed', { hours, minutes: rest })
  }
  return (
    <div className="space-y-1">
      <Label htmlFor="move-duration" className={REQUIRED_LABEL_CLASS}>{t('planner.createSheet.duration')}</Label>
      <Select value={String(form.fields.durationMinutes)} onValueChange={(value) => form.change({ durationMinutes: Number(value) })}>
        <SelectTrigger id="move-duration" aria-required className="min-h-11" data-testid="move-duration">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {moveDurationOptions(currentMinutes).map((minutes) => (
            <SelectItem key={minutes} value={String(minutes)} className="min-h-11">{label(minutes)}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

/** Only active bays are targets; a deactivated booked bay is named but cannot be picked. */
function BayField({ form }: { form: MoveAppointmentForm }) {
  const { t } = useTranslation('workshop')
  const active = (form.planner.data?.bays ?? []).filter((bay) => bay.isActive)
  const booked = form.bookedBay
  const bookedMissing = booked && !active.some((bay) => bay.id === booked.id)
  return (
    <div className="space-y-1">
      <Label htmlFor="move-bay" className={REQUIRED_LABEL_CLASS}>{t('planner.createSheet.bay')}</Label>
      <Select value={form.fields.bayId} onValueChange={(bayId) => form.change({ bayId })}>
        <SelectTrigger id="move-bay" aria-required className="min-h-11" data-testid="move-bay">
          <SelectValue placeholder={t('planner.createSheet.selectBay')} />
        </SelectTrigger>
        <SelectContent>
          {bookedMissing && (
            <SelectItem value={booked.id} disabled={!booked.isActive} className="min-h-11">
              {booked.isActive ? booked.name : t('moveAppointment.inactiveBay', { name: booked.name })}
            </SelectItem>
          )}
          {active.map((bay) => (
            <SelectItem key={bay.id} value={bay.id} className="min-h-11">{bay.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

/** Without the right to assign mechanics the current one stays and is only shown. */
function MechanicField({ form, target }: { form: MoveAppointmentForm; target: MoveAppointmentTarget }) {
  const { t } = useTranslation('workshop')
  const canAssign = useCanAssignPlannerMechanic(target.status)
  const { data: resources } = useWorkshopResources()
  const mechanics = (resources?.mechanics ?? []).filter((row) => row.isActive && row.role === 'MECHANIC')
  const currentMissing = target.mechanicId !== null && !mechanics.some((row) => row.id === target.mechanicId)
  return (
    <div className="space-y-1">
      <Label htmlFor="move-mechanic">{t('planner.createSheet.mechanicOptional')}</Label>
      <Select
        value={form.fields.mechanicId ?? NONE}
        disabled={!canAssign}
        onValueChange={(value) => form.change({ mechanicId: value === NONE ? null : value })}
      >
        <SelectTrigger id="move-mechanic" className="min-h-11" data-testid="move-mechanic">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE} className="min-h-11">{t('planner.createSheet.unassigned')}</SelectItem>
          {currentMissing && (
            <SelectItem value={target.mechanicId!} className="min-h-11">
              {target.mechanicName ?? t('moveAppointment.currentMechanic')}
            </SelectItem>
          )}
          {mechanics.map((mechanic) => (
            <SelectItem key={mechanic.id} value={mechanic.id} className="min-h-11">{mechanic.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

type Props = {
  form: MoveAppointmentForm
  target: MoveAppointmentTarget
  currentMinutes: number
  minDate: string
  maxDate: string
  timezone: string
}

/** Date, start, duration, bay and mechanic of the new appointment. */
export function MoveAppointmentFields({ form, target, currentMinutes, minDate, maxDate, timezone }: Props) {
  const { t } = useTranslation('workshop')
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div className="space-y-1">
        <Label htmlFor="move-date" className={REQUIRED_LABEL_CLASS}>{t('moveAppointment.date')}</Label>
        <DateField
          id="move-date"
          required
          minDate={minDate}
          maxDate={maxDate}
          value={form.fields.date}
          onChange={(date) => form.change({ date })}
          onInvalidChange={form.setDateInvalid}
          data-testid="move-date"
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="move-time" className={REQUIRED_LABEL_CLASS}>{t('planner.createSheet.start')}</Label>
        <TimeField
          id="move-time"
          required
          className="min-h-11"
          value={form.fields.time}
          onChange={(time) => form.change({ time })}
          onInvalidChange={form.setTimeInvalid}
        />
      </div>
      <DurationField form={form} currentMinutes={currentMinutes} />
      <BayField form={form} />
      <div className="sm:col-span-2">
        <MechanicField form={form} target={target} />
      </div>
      <div className="sm:col-span-2">
        <BringTimeFields
          value={form.fields.bring}
          onChange={(bring) => form.change({ bring })}
          onInvalidChange={form.setBringInvalid}
          startAt={moveWindow(form.fields, timezone)?.startAt ?? target.startIso}
          timezone={timezone}
        />
      </div>
    </div>
  )
}
