import { i18n } from '@/lib/i18n/init-i18n'
import { translateEnum } from '@/lib/i18n/enum-labels'
import { importFieldSegmentForEntity, isImportEntityTypeUi } from '@/lib/i18n/enum-registry'
import { getErrorMessage } from '@/lib/error-utils'

export type ImportIssue = {
  code?: string
  field?: string
  params?: Record<string, string>
}

/** Legacy documents have no wizard entity type, so their amount columns have own labels. */
const LEGACY_AMOUNT_CODES = new Set(['IMPORT_AMOUNT_OUT_OF_RANGE', 'IMPORT_LEGACY_NEGATIVE_TOTAL'])

/** The wizard label of a field, or null when this import type has none. */
function fieldLabel(entityType: string, field: string): string | null {
  if (field.startsWith('custom_fields.')) return field.slice('custom_fields.'.length)
  if (!isImportEntityTypeUi(entityType)) return null
  const segment = importFieldSegmentForEntity(entityType)
  return i18n.exists(`enums:importField.${segment}.${field}`)
    ? translateEnum('importField', segment, field)
    : null
}

/**
 * The translated text of a row issue, with the field it is about. A field without a wizard label is named by the
 * file's column when `mapping` is given, as in the error CSV.
 */
export function formatIssueMessage(
  entityType: string,
  issue: ImportIssue,
  mapping?: Record<string, string>,
): string {
  const message = getErrorMessage({ data: issue })
  // The quantity text names its column itself, and opening stock has no wizard field labels.
  if (!issue.field || issue.code === 'IMPORT_QUANTITY_NOT_WHOLE') return message
  if (LEGACY_AMOUNT_CODES.has(issue.code ?? '')) {
    return `${message} (${translateEnum('importAmountField', issue.field)})`
  }
  const label = fieldLabel(entityType, issue.field) ?? mapping?.[issue.field]
  return label ? `${message} (${label})` : message
}
