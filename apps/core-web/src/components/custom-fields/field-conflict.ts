import type { TFunction } from 'i18next'
import type { CustomFieldDefinition } from '@/api/custom-fields'
import { formatNumberDisplay } from '@/lib/localized-number'
import { getErrorCode } from '@/lib/error-utils'

/** Vehicle and order values that someone else changed since they were loaded. Customers ask in their own dialog. */
const CONFLICT_CODES: ReadonlySet<string> = new Set(['VEHICLE_FIELD_CONFLICT', 'WORKSHOP_ORDER_FIELD_STALE'])

export function isCustomFieldConflict(error: unknown): boolean {
  return CONFLICT_CODES.has(getErrorCode(error) ?? '')
}

/** A value as the conflict notice names it. */
export function describeCustomValue(
  def: CustomFieldDefinition,
  value: unknown,
  language: string,
  t: TFunction<'common'>,
): string {
  if (def.type === 'BOOLEAN') return value === true ? t('customFields.booleanYes') : t('customFields.booleanNo')
  if (value === null || value === undefined || value === '') return t('customFields.emptyValue')
  if (def.type === 'NUMBER' && typeof value === 'number') return formatNumberDisplay(value, language)
  if (def.type === 'DATE' && typeof value === 'string') return value.slice(0, 10).split('-').reverse().join('.')
  return String(value)
}
