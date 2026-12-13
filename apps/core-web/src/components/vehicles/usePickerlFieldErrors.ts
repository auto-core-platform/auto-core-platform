import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { i18n } from '@/lib/i18n'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import {
  pickerlFieldForServerCode,
  validatePickerlForm,
  type PickerlFieldErrorCode,
  type PickerlFieldErrors,
  type PickerlFormValues,
} from './pickerl-form-validation'

/** Copy for a field error: backend business-rule codes use the shared error catalogue, client checks the dialog's own. */
function fieldErrorText(code: PickerlFieldErrorCode | undefined): string | undefined {
  if (!code) return undefined
  const key = code.startsWith('INSPECTION_RECORD_') ? `errors:codes.${code}` : `vehicles:recordPickerlDialog.errors.${code}`
  return i18n.t(key, { defaultValue: '' })
}

/** Field errors of the "Neue Plakette eintragen" dialog: set by the pre-send check or a backend rule code, cleared when the field changes. */
export function usePickerlFieldErrors() {
  const [errors, setErrors] = useState<PickerlFieldErrors>({})

  const reset = useCallback(() => setErrors({}), [])
  const clear = useCallback((field: keyof PickerlFieldErrors) => {
    setErrors((current) => (current[field] ? { ...current, [field]: undefined } : current))
  }, [])

  /** True when the form may be sent; otherwise the errors are shown at their fields. */
  const validate = useCallback((form: PickerlFormValues) => {
    const invalid = validatePickerlForm(form)
    setErrors(invalid)
    return !Object.values(invalid).some(Boolean)
  }, [])

  /** True when the failure belongs to a field (shown there); false leaves it to the caller's toast. */
  const applyServerError = useCallback((error: unknown) => {
    const code = getErrorCode(error)
    const field = pickerlFieldForServerCode(code)
    if (!field || !code) return false
    setErrors({ [field]: code as PickerlFieldErrorCode })
    return true
  }, [])

  /** A rule code shows at its field; any other failure becomes a toast with the generic fallback text. */
  const reportSaveFailure = useCallback(
    (error: unknown, fallbackMessage: string) => {
      if (!applyServerError(error)) {
        toast.error(getErrorMessage(error, fallbackMessage))
      }
    },
    [applyServerError],
  )

  return {
    inspectedOn: fieldErrorText(errors.inspectedOn),
    dueYear: fieldErrorText(errors.dueYear),
    dueMonth: fieldErrorText(errors.dueMonth),
    reset,
    clear,
    validate,
    reportSaveFailure,
  }
}
