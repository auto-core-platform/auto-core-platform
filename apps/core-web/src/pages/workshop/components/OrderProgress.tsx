import { useTranslation } from 'react-i18next'
import { ProgressSteps } from '@/components/ui/progress-steps'

/** The work order's status path, in order. Labels are the status badge labels, so both always use the same words. */
export const ORDER_PROGRESS_STATUSES = ['SCHEDULED', 'INTAKE', 'IN_PROGRESS', 'COMPLETED', 'INVOICED'] as const

/** Index of the current step, or null when no stepper is shown (CANCELLED, unknown status). Status only. */
export function orderProgressIndex(status: string): number | null {
  const index = (ORDER_PROGRESS_STATUSES as readonly string[]).indexOf(status)
  return index < 0 ? null : index
}

/** Read-only work order progress Geplant > Annahme > In Bearbeitung > Abgeschlossen > Verrechnet (shared `ProgressSteps`). */
export function OrderProgress({ status }: { status: string }) {
  const { t } = useTranslation('workshop')
  const { t: enumLabel } = useTranslation('enums')
  const current = orderProgressIndex(status)
  if (current === null) return null
  return (
    <ProgressSteps
      steps={ORDER_PROGRESS_STATUSES.map((step) => ({ id: step, label: enumLabel(`status.${step}`) }))}
      current={current}
      label={t('orderProgress.label')}
      data-testid="order-progress"
    />
  )
}
