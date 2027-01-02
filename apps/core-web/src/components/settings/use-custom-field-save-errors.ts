import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { CustomFieldEntity } from '@/api/custom-fields'
import { getErrorBody, getErrorMessage } from '@/lib/error-utils'

const KEY_ERROR_CODES: ReadonlySet<string> = new Set([
  'CUSTOM_FIELD_KEY_INVALID',
  'CUSTOM_FIELD_KEY_CONFLICT',
  'CUSTOM_FIELD_KEY_RESERVED',
])

const PRINT_TEXTS = ['label', 'label_en', 'options', 'option_labels_en'] as const

export type UnprintableContent = {
  entity: CustomFieldEntity
  /** Records holding such a character; `recordIds` lists the first ones. */
  count: number
  recordIds: string[]
  texts: (typeof PRINT_TEXTS)[number][]
}

type SaveErrors = {
  form: string | null
  key: string | null
  needsArt9Confirm: boolean
  /** Number of vehicles with a value, while the keep-or-clear question is open. */
  printChoiceCount: number | null
  unprintable: UnprintableContent | null
  versionConflict: boolean
}

const NO_ERRORS: SaveErrors = {
  form: null,
  key: null,
  needsArt9Confirm: false,
  printChoiceCount: null,
  unprintable: null,
  versionConflict: false,
}

type ErrorBody = {
  code?: string
  params?: { count?: string | number; entity?: string }
  printRecords?: { id: string }[]
  printTexts?: string[]
}

function unprintableContent(body: ErrorBody): UnprintableContent {
  return {
    entity: body.params?.entity as CustomFieldEntity,
    count: Number(body.params?.count ?? 0),
    recordIds: (body.printRecords ?? []).map((record) => record.id),
    texts: PRINT_TEXTS.filter((text) => body.printTexts?.includes(text)),
  }
}

/** What one refused save puts on screen. */
function toSaveErrors(body: ErrorBody, message: string, typedKey: string): Omit<SaveErrors, 'needsArt9Confirm'> {
  const none = { ...NO_ERRORS }
  if (body.code === 'CUSTOM_FIELD_PRINT_CHOICE_REQUIRED') {
    return { ...none, printChoiceCount: Number(body.params?.count ?? 0) }
  }
  if (body.code === 'CUSTOM_FIELD_VERSION_CONFLICT') return { ...none, form: message, versionConflict: true }
  if (typedKey.trim() !== '' && body.code !== undefined && KEY_ERROR_CODES.has(body.code)) {
    return { ...none, key: message }
  }
  const unprintable = body.code === 'CUSTOM_FIELD_PRINT_UNSUPPORTED_CHARACTERS' ? unprintableContent(body) : null
  return { ...none, form: message, unprintable }
}

/** Sorts a failed save into the form alert, the key field or one of the questions of the print option. */
export function useCustomFieldSaveErrors() {
  const { t } = useTranslation('settings')
  const [errors, setErrors] = React.useState<SaveErrors>(NO_ERRORS)

  const reset = React.useCallback(() => setErrors(NO_ERRORS), [])
  // An open keep-or-clear question stays while the answer is being saved.
  const clearMessages = () =>
    setErrors((current) => ({ ...current, form: null, key: null, unprintable: null, versionConflict: false }))
  const clearKeyError = () => setErrors((current) => ({ ...current, key: null }))

  const report = (error: unknown, typedKey: string) => {
    const body = (getErrorBody(error) ?? {}) as ErrorBody
    const next = toSaveErrors(body, getErrorMessage(error, t('customFields.saveFailed')), typedKey)
    setErrors((current) => ({
      ...next,
      needsArt9Confirm:
        current.needsArt9Confirm || body.code === 'CUSTOM_FIELD_ART9_CONFIRMATION_REQUIRED',
    }))
  }

  return { ...errors, reset, clearMessages, clearKeyError, report }
}
