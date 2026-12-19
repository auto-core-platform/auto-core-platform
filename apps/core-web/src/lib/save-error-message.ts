import { i18n } from '@/lib/i18n'
import { getBadRequestFields, getApiErrorBody, getErrorMessage } from '@/api/api-error'
import { getErrorStatus } from '@/lib/error-utils'

const MAX_FIELDS_SHOWN = 3

/** True when the server sent no domain-specific code, only the generic HTTP one, `VALIDATION_FAILED` (or none). */
function hasGenericCode(error: unknown, genericCode: string): boolean {
  const code = getApiErrorBody(error)?.code
  return typeof code !== 'string' || code === genericCode || code === 'VALIDATION_FAILED'
}

/**
 * Message for a failed save/post. Tells a real network problem (no HTTP status) apart from a
 * 400 with field errors and a 409 conflict, so users are not told to check their connection
 * when the server answered.
 */
export function getSaveErrorMessage(error: unknown): string {
  const status = getErrorStatus(error)
  if (status === null) {
    return getErrorMessage(error, i18n.t('common:documentSave.checkConnection'))
  }
  if (status === 409 && hasGenericCode(error, 'HTTP_409')) {
    return i18n.t('common:documentSave.conflict')
  }
  if ((status === 400 || status === 422) && hasGenericCode(error, `HTTP_${status}`)) {
    const fields = getBadRequestFields(error)
    if (fields.length > 0) {
      const shown = fields.slice(0, MAX_FIELDS_SHOWN).join(', ')
      return i18n.t('common:documentSave.invalidFields', {
        fields: fields.length > MAX_FIELDS_SHOWN ? `${shown}, …` : shown,
      })
    }
  }
  return getErrorMessage(error)
}
