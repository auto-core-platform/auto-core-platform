import { useState } from 'react'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'

/**
 * AUT-4351: a part of a brand the supplier is not assigned is a warning. The server answers
 * `VENDOR_BRAND_NOT_SUPPORTED` until the request says the user confirmed it.
 */
export function useOtherBrandConfirm() {
  const [pending, setPending] = useState<{ message: string; confirm: () => void } | null>(null)
  return {
    pending,
    /** True when the error is this warning: the dialog then offers to run `confirm`. */
    ask: (error: unknown, confirm: () => void) => {
      if (getErrorCode(error) !== 'VENDOR_BRAND_NOT_SUPPORTED') return false
      setPending({ message: getErrorMessage(error), confirm })
      return true
    },
    close: () => setPending(null),
  }
}

export type OtherBrandConfirm = ReturnType<typeof useOtherBrandConfirm>
