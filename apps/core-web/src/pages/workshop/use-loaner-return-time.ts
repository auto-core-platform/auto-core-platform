import { useLoanerReturnCostPreview } from '@/api/loaner-vehicles'
import type { LoanerReturnTarget } from './loaner-return-summary'
import { useLoanerActualTime } from './use-loaner-actual-time'

/** The return time and the cost proposal that belongs to it. */
export function useLoanerReturnTime(booking: LoanerReturnTarget | null) {
  const time = useLoanerActualTime({ notBefore: booking?.handedOverAt })
  const preview = useLoanerReturnCostPreview(booking?.id ?? null, time.iso)

  /** Both checks run, so every field error shows at once. */
  function validateWith<T>(validateForm: () => T): T | null {
    const timeOk = time.validate()
    const result = validateForm()
    return timeOk ? result : null
  }

  return {
    time,
    preview: preview.data,
    previewFailed: preview.isError,
    previewStale: preview.isPlaceholderData,
    validateWith,
  }
}
