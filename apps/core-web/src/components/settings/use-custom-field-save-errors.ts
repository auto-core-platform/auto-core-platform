import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { getErrorBody, getErrorMessage } from '@/lib/error-utils'

const KEY_ERROR_CODES: ReadonlySet<string> = new Set([
  'CUSTOM_FIELD_KEY_INVALID',
  'CUSTOM_FIELD_KEY_CONFLICT',
  'CUSTOM_FIELD_KEY_RESERVED',
])

type SaveErrors = {
  form: string | null
  key: string | null
  needsArt9Confirm: boolean
}

const NO_ERRORS: SaveErrors = { form: null, key: null, needsArt9Confirm: false }

/** Sorts a failed save into the form alert or, for a key the user typed, the key field. */
export function useCustomFieldSaveErrors() {
  const { t } = useTranslation('settings')
  const [errors, setErrors] = React.useState<SaveErrors>(NO_ERRORS)

  const reset = React.useCallback(() => setErrors(NO_ERRORS), [])
  const clearMessages = () => setErrors((current) => ({ ...current, form: null, key: null }))
  const clearKeyError = () => setErrors((current) => ({ ...current, key: null }))

  const report = (error: unknown, typedKey: string) => {
    const code = getErrorBody(error)?.code
    const atKey = typedKey.trim() !== '' && code !== undefined && KEY_ERROR_CODES.has(code)
    const message = getErrorMessage(error, t('customFields.saveFailed'))
    setErrors((current) => ({
      form: atKey ? null : message,
      key: atKey ? message : null,
      needsArt9Confirm:
        current.needsArt9Confirm || code === 'CUSTOM_FIELD_ART9_CONFIRMATION_REQUIRED',
    }))
  }

  return { ...errors, reset, clearMessages, clearKeyError, report }
}
