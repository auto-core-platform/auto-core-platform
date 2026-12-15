import { useTranslation } from 'react-i18next'
import type { WorkshopOrder } from '@/api/types'
import { scheduledStartOf, type ScheduledOrderDecision } from '@/features/workshop/scheduled-order-choice'
import { formatDateTime } from '@/lib/format/display'
import { Alert, AlertDescription } from '../ui/alert'

const OPTIONS = ['take', 'separate'] as const

function taskSummary(order: WorkshopOrder): string | null {
    const titles = (order.tasks ?? []).map((task) => task.title).filter(Boolean)
    return titles.length > 0 ? titles.slice(0, 3).join(', ') : (order.reported_issue ?? null)
}

/** The appointment of the vehicle with the decision to take it over or to open a separate order (AUT-1955). */
export function ScheduledOrderChoiceField({ decision }: { decision: ScheduledOrderDecision }) {
    const { t } = useTranslation('workshop')
    const { order, choice, showMissing, choose } = decision
    if (!order) return null
    const summary = taskSummary(order)
    return (
        <fieldset className="space-y-2" aria-describedby={showMissing ? 'scheduled-choice-error' : undefined}>
            <legend className="text-sm font-medium">
                {t('orderIntake.scheduled.title', {
                    orderNumber: order.order_number,
                    when: formatDateTime(scheduledStartOf(order)),
                })}
            </legend>
            {summary ? <p className="text-sm text-muted-foreground">{summary}</p> : null}
            {OPTIONS.map((option) => (
                <label key={option} data-tour={`intake-scheduled-${option}`} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
                    <input
                        type="radio"
                        name="scheduled-order-choice"
                        className="size-5"
                        checked={choice === option}
                        onChange={() => choose(option)}
                    />
                    {t(`orderIntake.scheduled.${option}`)}
                </label>
            ))}
            {showMissing ? (
                <Alert variant="destructive">
                    <AlertDescription id="scheduled-choice-error">{t('orderIntake.scheduled.required')}</AlertDescription>
                </Alert>
            ) : null}
        </fieldset>
    )
}
