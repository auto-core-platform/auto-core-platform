import type { TFunction } from 'i18next'
import { normalizeApiError } from '@/api/api-error'
import { requestEntityActionConfirm } from '@/features/actions/action-confirm-host'

export const WORKSHOP_TASK_LABOR_RUNNING_CODE = 'WORKSHOP_TASK_LABOR_RUNNING'

/** AUT-3185: the mechanic(s) with time still running on a task the status change would leave, or null for any other error. */
export function runningLaborMechanic(error: unknown): string | null {
  const normalized = normalizeApiError(error)
  if (normalized?.code !== WORKSHOP_TASK_LABOR_RUNNING_CODE) return null
  return normalized.params.mechanicName ?? ''
}

/** Asks the office whether to end the running time and change the status; `onConfirm` repeats the change with it. */
export function askEndRunningLabor(input: {
  mechanicName: string
  t: TFunction<'workshop'>
  onConfirm: () => void
}): void {
  const { mechanicName, t, onConfirm } = input
  requestEntityActionConfirm({
    title: t('orderDetail.laborRunning.title'),
    description: t('orderDetail.laborRunning.body', { name: mechanicName }),
    confirmLabel: t('orderDetail.laborRunning.confirm'),
    onConfirm: () => onConfirm(),
  })
}
