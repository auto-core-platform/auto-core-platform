import { useTranslation } from 'react-i18next'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { isBeforeDateInput, todayInputValue } from '@/lib/date-utils'

export type TaskDue = { day: string; time: string }

/** Why the due day is not acceptable, as a short line for the disabled save button. */
export function useDueProblem(day: string): string | null {
  const { t } = useTranslation('tasks')
  if (!day) return t('reasons.dueRequired')
  return isBeforeDateInput(day, todayInputValue()) ? t('reasons.duePast') : null
}

export function TaskDueFields({
  idPrefix,
  label,
  value,
  onChange,
}: {
  idPrefix: string
  label: string
  value: TaskDue
  onChange: (value: TaskDue) => void
}) {
  const { t } = useTranslation('tasks')
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_8rem] gap-2">
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-day`} className={REQUIRED_LABEL_CLASS}>
          {label}
        </Label>
        <DateField
          id={`${idPrefix}-day`}
          aria-required
          minDate={todayInputValue()}
          value={value.day}
          onChange={(day) => onChange({ ...value, day })}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-time`}>{t('fields.time')}</Label>
        <Input
          id={`${idPrefix}-time`}
          type="time"
          className="max-sm:min-h-11"
          value={value.time}
          onChange={(event) => onChange({ ...value, time: event.target.value })}
        />
      </div>
    </div>
  )
}
