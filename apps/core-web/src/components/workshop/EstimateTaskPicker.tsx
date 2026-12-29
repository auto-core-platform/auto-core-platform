import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  fetchWorkshopEstimateSelectionQuote,
  useWorkshopEstimateVersion,
  type WorkshopEstimateVersionSummary,
} from '@/api/workshop-estimates'
import { Checkbox } from '@/components/ui/checkbox'

/**
 * The tasks of a sent version as the advisor ticks them on the phone. The amount to quote follows the ticks and
 * is computed by the server, so it matches what the order and the invoice will charge.
 */
export function useAdvisorTaskSelection(version: WorkshopEstimateVersionSummary, onAmount: (gross: string) => void) {
  const detail = useWorkshopEstimateVersion(version.id)
  const tasks = detail.data?.tasks ?? []
  const [declinedKeys, setDeclinedKeys] = useState<string[]>([])
  const [quotedGross, setQuotedGross] = useState<string | null>(null)
  const latest = useRef(0)
  const nothingSelected = tasks.length > 0 && declinedKeys.length === tasks.length

  const show = (gross: string | null) => {
    setQuotedGross(gross)
    onAmount(gross ?? '')
  }

  const reset = () => {
    latest.current += 1
    setDeclinedKeys([])
    show(version.total_gross)
  }

  const toggle = (key: string, included: boolean) => {
    const next = included ? declinedKeys.filter((entry) => entry !== key) : [...declinedKeys, key]
    if (next.length === 0) return reset()
    const request = ++latest.current
    setDeclinedKeys(next)
    show(null)
    if (next.length === tasks.length) return
    fetchWorkshopEstimateSelectionQuote(version.id, next).then(
      (quote) => {
        if (request === latest.current) show(quote.total_gross)
      },
      () => {
        if (request === latest.current) reset()
      },
    )
  }

  const expectedGross = declinedKeys.length > 0 ? quotedGross : version.total_gross

    /** A declined estimate has no task choice, so the ticks go back to all. */
  const resetWhenDeclined = (decision: string) => {
    if (decision === 'DECLINED') reset()
  }

  return { tasks, declinedKeys, expectedGross, nothingSelected, toggle, resetWhenDeclined }
}

/** Checkboxes per task; renders nothing for an estimate with a single task, which cannot be split. */
export function EstimateTaskPicker({ selection }: { selection: ReturnType<typeof useAdvisorTaskSelection> }) {
  const { t } = useTranslation('workshop')
  if (selection.tasks.length < 2) return null
  return (
    <fieldset className="space-y-1 rounded-md border p-3">
      <legend className="px-1 text-sm font-medium">{t('estimateDecision.record.tasks')}</legend>
      {selection.tasks.map((task) => (
        <label key={task.key} htmlFor={`decision-task-${task.key}`} className="flex min-h-11 items-center gap-3 text-sm">
          <Checkbox
            id={`decision-task-${task.key}`}
            className="h-6 w-6"
            checked={!selection.declinedKeys.includes(task.key)}
            disabled={task.mandatory}
            onCheckedChange={(value) => selection.toggle(task.key, value === true)}
          />
          <span className="min-w-0 flex-1 break-words">{task.title}</span>
          {task.mandatory && <span className="shrink-0 text-xs text-muted-foreground">{t('estimateDecision.record.taskMandatory')}</span>}
        </label>
      ))}
    </fieldset>
  )
}
