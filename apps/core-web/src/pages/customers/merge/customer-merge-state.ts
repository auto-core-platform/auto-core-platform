import { getErrorMessage } from '@/api/api-error'
import type { CustomerMergePreview } from '@/api/customer-merge'

type PreviewState = {
  data?: CustomerMergePreview
  isError: boolean
  error: unknown
}

type MergeState = {
  /** Why the merge cannot be confirmed yet, or null when it can. */
  reasonKey: 'merge.reasonTarget' | 'merge.reasonBlocked' | 'merge.reasonPreview' | null
  error: string | null
}

export function describeMergeState(hasTarget: boolean, preview: PreviewState): MergeState {
  const blockedBy = preview.data?.blockedBy
  const error = blockedBy
    ? getErrorMessage({ status: 409, data: { code: blockedBy } })
    : preview.isError
      ? getErrorMessage(preview.error)
      : null
  if (!hasTarget) return { reasonKey: 'merge.reasonTarget', error }
  if (error) return { reasonKey: 'merge.reasonBlocked', error }
  return { reasonKey: preview.data ? null : 'merge.reasonPreview', error }
}
