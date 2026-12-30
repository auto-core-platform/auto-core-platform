import { useTranslation } from 'react-i18next'
import { formatQuantityLocalized } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  activePreset,
  endForPreset,
  PLANNER_DURATION_PRESETS,
  type PlannerDurationPreset,
} from '@/features/workshop/planner/planner-duration'
import type { AppointmentType } from '@/api/online-booking'
import type { components } from '@/api/generated/openapi'

type WorkshopOpeningHour = components['schemas']['WorkshopOpeningHourDto']
type PlannerHoliday = components['schemas']['PlannerHolidayDto']

type PlannerDurationPickerProps = {
  selection: {
    types: AppointmentType[]
    typeId: string
    onTypeChange: (type: AppointmentType | null) => void
  }
  /** Set while an existing order is scheduled: no type or duration shortcuts then. */
  scheduledOrderId?: string
  window: {
    startAt: string
    endAt: string
    openings: WorkshopOpeningHour[]
    holidays: PlannerHoliday[]
    timezone: string
  }
  onEndChange: (endIso: string) => void
  /** Duration picked before there is a start; it drives the free time suggestions. */
  picked: PlannerDurationPreset | null
  onPick: (preset: PlannerDurationPreset) => void
}

const NO_TYPE = 'none'

/** Appointment type (sets the end and the task) above quick durations for free-text appointments. */
export function PlannerDurationPicker({
  selection: { types, typeId, onTypeChange },
  scheduledOrderId,
  window: { startAt, endAt, openings, holidays, timezone },
  onEndChange,
  picked,
  onPick,
}: PlannerDurationPickerProps) {
  const { t, i18n } = useTranslation('workshop')
  if (scheduledOrderId) return null
  const active = startAt ? activePreset(startAt, endAt, openings, holidays, timezone) : picked
  const presetLabel = (preset: PlannerDurationPreset) => {
    if (preset === 'day') return t('planner.createSheet.durationDay')
    return preset < 60
      ? t('planner.createSheet.durationMinutes', { minutes: preset })
      : t('planner.createSheet.durationHours', { hours: formatQuantityLocalized(preset / 60, i18n.language) })
  }

  return (
    <div className="space-y-3">
      {types.length > 0 && (
        <div className="space-y-2">
          <Label htmlFor="planner-appointment-type">{t('planner.createSheet.appointmentType')}</Label>
          <Select
            value={typeId || NO_TYPE}
            onValueChange={(value) => onTypeChange(types.find((type) => type.id === value) ?? null)}
          >
            <SelectTrigger id="planner-appointment-type">
              <SelectValue placeholder={t('planner.createSheet.appointmentTypeNone')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_TYPE}>{t('planner.createSheet.appointmentTypeNone')}</SelectItem>
              {types.map((type) => (
                <SelectItem key={type.id} value={type.id}>
                  {t('planner.createSheet.appointmentTypeOption', { name: type.name, minutes: type.defaultDurationMinutes })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      <div className="space-y-2">
        <Label id="planner-duration-label">{t('planner.createSheet.duration')}</Label>
        <div role="group" aria-labelledby="planner-duration-label" className="flex flex-wrap gap-2">
          {PLANNER_DURATION_PRESETS.map((preset) => (
            <Button
              key={preset}
              type="button"
              size="sm"
              variant={active === preset ? 'default' : 'outline'}
              aria-pressed={active === preset}
              className="min-h-11 sm:min-h-9"
              data-action-exempt="ui-state"
              onClick={() => {
                const end = endForPreset(preset, startAt, openings, holidays, timezone)
                // "Whole day" on a closed day has no end.
                if (startAt && !end) return
                // A hand-picked duration no longer matches the type's duration: book it as free text.
                onTypeChange(null)
                onPick(preset)
                if (end) onEndChange(end)
              }}
            >
              {presetLabel(preset)}
            </Button>
          ))}
        </div>
      </div>
    </div>
  )
}
