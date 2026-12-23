import { createElement } from 'react'
import { normalizeApiError } from '@/api/api-error'
import { requestEntityActionConfirm } from '@/features/actions/action-confirm-host'

export const EXTRA_WORK_CODE = 'WORKSHOP_ESTIMATE_EXTRA_WORK_UNCONFIRMED'

export interface ExtraWorkConflict {
  estimateNumber: string
  approvedGross: string
  currentGross: string
  declined: boolean
}

/** AUT-3871: the amounts of a 409 for declined or unconfirmed extra work, or null for any other error. */
export function extraWorkConflictOf(error: unknown): ExtraWorkConflict | null {
  const normalized = normalizeApiError(error)
  if (normalized?.code !== EXTRA_WORK_CODE) return null
  const { estimateNumber = '', approvedGross = '', currentGross = '', declined } = normalized.params
  return {
    estimateNumber: String(estimateNumber),
    approvedGross: String(approvedGross),
    currentGross: String(currentGross),
    declined: declined === 'true',
  }
}

export interface ExtraWorkRequest {
  orderId: string
  conflict: ExtraWorkConflict
  /** Repeats the blocked step once one of the two ways is saved. */
  resume: () => void
}

function close(): void {
  requestEntityActionConfirm({ title: '', description: '', onConfirm: () => undefined, element: createElement('span') })
}

/** Shows the question in the confirm host of the app shell; the dialog is loaded only when it is needed. */
export async function requestExtraWork(request: ExtraWorkRequest): Promise<void> {
  const { default: ExtraWorkDialog } = await import('@/pages/workshop/components/ExtraWorkDialog')
  requestEntityActionConfirm({
    title: '',
    description: '',
    onConfirm: () => undefined,
    element: createElement(ExtraWorkDialog, { ...request, key: request.conflict.currentGross, onClose: close }),
  })
}
