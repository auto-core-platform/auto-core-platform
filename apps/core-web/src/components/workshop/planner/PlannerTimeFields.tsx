import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Label } from '@/components/ui/label'
import { formatIsoDateTimeInZone, zonedWallClockToUtc } from '@/lib/format'

type PlannerTimeFieldsProps = {
  timezone: string
  startAt: string
  endAt: string
  /** A running order keeps its window (AUT-2521). */
  disabled: boolean
  onStartChange: (iso: string) => void
  onEndChange: (iso: string) => void
}

/** Start and end of the planner sheet as local date-time inputs in the site timezone. */
export function PlannerTimeFields({ timezone, startAt, endAt, disabled, onStartChange, onEndChange }: PlannerTimeFieldsProps) {
  const { t } = useTranslation('workshop')
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div className="space-y-2">
        <Label htmlFor="planner-start" className={REQUIRED_LABEL_CLASS}>{t('planner.createSheet.start')}</Label>
        <Input
          id="planner-start"
          aria-required
          type="datetime-local"
          disabled={disabled}
          value={toLocalInputValue(startAt, timezone)}
          onChange={(event) => onStartChange(fromLocalInputValue(event.target.value, timezone))}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="planner-end" className={REQUIRED_LABEL_CLASS}>{t('planner.createSheet.end')}</Label>
        <Input
          id="planner-end"
          aria-required
          type="datetime-local"
          disabled={disabled}
          value={toLocalInputValue(endAt, timezone)}
          onChange={(event) => onEndChange(fromLocalInputValue(event.target.value, timezone))}
        />
      </div>
    </div>
  )
}

function toLocalInputValue(iso: string, timeZone: string): string {
  if (!iso) return ''
  const formatted = formatIsoDateTimeInZone(iso, timeZone)
  if (!formatted) return ''
  const [datePart, timePart] = formatted.split(' ')
  return `${datePart}T${timePart.slice(0, 5)}`
}

function fromLocalInputValue(value: string, timeZone: string): string {
  if (!value) return ''
  const [datePart, timePart] = value.split('T')
  const [year, month, day] = datePart.split('-').map(Number)
  const [hour, minute] = timePart.split(':').map(Number)
  return zonedWallClockToUtc(timeZone, year, month, day, hour, minute).toISOString()
}
