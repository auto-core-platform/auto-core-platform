import { useState } from 'react'
import { readPaymentWarnings, type PaymentWarning } from './payment-checks'

/** Holds a booking the API asked back about (AUT-3327) until the user confirms or dismisses it. */
export function usePaymentWarnings<Input extends object>() {
  const [asked, setAsked] = useState<{ warnings: PaymentWarning[]; input: Input } | null>(null)

  /** True when the error is such a question; any other error stays with the caller. */
  const ask = (error: unknown, input: Input) => {
    const warnings = readPaymentWarnings(error)
    if (warnings) setAsked({ warnings, input })
    return warnings !== null
  }

  return {
    ask,
    /** Props of `PaymentWarningDialog`; confirming books the held input with `confirmWarnings`. */
    dialog: (book: (input: Input & { confirmWarnings?: boolean }) => void) => ({
      warnings: asked?.warnings ?? null,
      onCancel: () => setAsked(null),
      onConfirm: () => {
        if (!asked) return
        setAsked(null)
        book({ ...asked.input, confirmWarnings: true })
      },
    }),
  }
}
