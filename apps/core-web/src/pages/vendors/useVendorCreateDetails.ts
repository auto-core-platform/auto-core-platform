import { useCallback, useState } from 'react'
import {
  EMPTY_DETAILS,
  createErrorsFromRefusal,
  toCreateDetails,
  toDetailsDraft,
  validateDetails,
  type VendorCreateDetails,
  type VendorCreateErrors,
  type VendorCreateField,
  type VendorDetailsField,
} from './vendor-create-details'

/** State of the "Weitere Angaben" part of the create dialog. */
export function useVendorCreateDetails(revealInvalid: () => void) {
  const [draft, setDraft] = useState(EMPTY_DETAILS)
  const [errors, setErrors] = useState<VendorCreateErrors>({})
  const [expanded, setExpanded] = useState(false)

  const clearError = useCallback((field: VendorCreateField) => {
    setErrors((current) => ({ ...current, [field]: undefined }))
  }, [])

  const onChange = (field: VendorDetailsField, value: string) => {
    clearError(field)
    setDraft((current) => ({ ...current, [field]: value }))
  }

  /** A collapsed section keeps its entries: they are still checked, and opened when one is wrong. */
  const validate = () => {
    const found = validateDetails(draft)
    setErrors(found)
    if (Object.keys(found).length === 0) return true
    setExpanded(true)
    revealInvalid()
    return false
  }

  /** Takes a refused create back; true when the refusal is shown at one of these fields or the e-mail. */
  const restore = useCallback((details: VendorCreateDetails | undefined, error: unknown) => {
    const found = createErrorsFromRefusal(error)
    setDraft(toDetailsDraft(details))
    setErrors(found)
    setExpanded(Boolean(details && Object.keys(details).length > 0) || Object.keys(found).length > 0)
    revealInvalid()
    return Object.keys(found).length > 0
  }, [revealInvalid])

  const reset = () => {
    setDraft(EMPTY_DETAILS)
    setErrors({})
    setExpanded(false)
  }

  return {
    expanded,
    errors,
    fieldProps: { draft, errors, onChange },
    toggle: () => setExpanded((open) => !open),
    /** Without the bank right the API refuses an IBAN, and the field is not shown. */
    toRequest: (canEditBank: boolean) => toCreateDetails(canEditBank ? draft : { ...draft, iban: '' }),
    clearError,
    clearErrors: () => setErrors({}),
    validate,
    restore,
    reset,
  }
}
