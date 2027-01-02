import { getSessionInspectionContext } from './inspection-wording'
import { useTranslation } from 'react-i18next'
import type { TOptions } from 'i18next'

import {
  importFieldSegmentForEntity,
  type DataTableColumnId,
  type ImplementedImportEntityType,
  type ImportEntityTypeUi,
} from './enum-registry'
import { i18n } from './init-i18n'

type EnumsTFunction = (key: string, options?: TOptions) => string

function enumsT(): EnumsTFunction {
  return i18n.getFixedT(i18n.language, 'enums') as EnumsTFunction
}

export function translateEnum(...parts: string[]): string {
  return enumsT()(parts.join('.'))
}

export function translateEnumOptions(parts: string[], options?: TOptions): string {
  return enumsT()(parts.join('.'), options)
}

/**
 * Label for a wire value under `enums:<namespace>.<VALUE>`. Values without their own key — a code the
 * locale files do not know yet — fall back to `enums:<namespace>.generic` instead of showing the code.
 */
export function translateEnumWithGenericFallback(namespace: string, value: string): string {
  return enumsT()(`${namespace}.${value}`, {
    context: getSessionInspectionContext(),
    defaultValue: translateEnum(namespace, 'generic'),
  })
}

/** Localized label for a shared status wire value (`enums:status.<VALUE>`). */
export function formatStatusLabel(status: string): string {
  return enumsT()(`status.${status}`, {
    defaultValue: enumsT()('status.UNKNOWN'),
  })
}

/** Pickerl status label (`enums:pickerlStatus.<VALUE>`): there OVERDUE reads "Abgelaufen", not the shared "Überfällig". */
export function formatPickerlStatusLabel(status: string): string {
  return enumsT()(`pickerlStatus.${status}`, { defaultValue: formatStatusLabel(status) })
}

/**
 * Localized label for a tyre set wire value. Tyre-set wording lives in `enums:tyreSetStatus.*`
 * (its NEW means "not racked yet"); values without a tyre-set key fall back to `enums:status.*`.
 */
export function formatTyreSetStatusLabel(status: string): string {
  return enumsT()(`tyreSetStatus.${status}`, { defaultValue: formatStatusLabel(status) })
}

/**
 * `formatStatusLabel` for components: subscribes to the UI language, so a badge that only renders a
 * wire value re-renders in the new language instead of keeping the label of the previous one.
 */
export function useStatusLabel(status: string): string {
  // Subscribes the component to `languageChanged`; the label itself is read from the active language.
  useTranslation('enums')
  return formatStatusLabel(status)
}

export function formatInventoryTransactionType(type: string): string {
  return translateEnum('inventoryTransactionType', type)
}

export function formatStockAdjustmentReason(reason: string): string {
  switch (reason) {
    case 'INVENTORY_COUNT':
      return translateEnum('stockAdjustmentReason', 'INVENTORY_COUNT')
    case 'BREAKAGE':
      return translateEnum('stockAdjustmentReason', 'BREAKAGE')
    case 'SHRINKAGE':
      return translateEnum('stockAdjustmentReason', 'SHRINKAGE')
    case 'FOUND':
      return translateEnum('stockAdjustmentReason', 'FOUND')
    case 'BOOKING_ERROR':
      return translateEnum('stockAdjustmentReason', 'BOOKING_ERROR')
    case 'OTHER':
      return translateEnum('stockAdjustmentReason', 'OTHER')
    default:
      return translateEnum('stockAdjustmentReason', reason)
  }
}

export function formatStockAdjustmentValueSource(source: string): string {
  switch (source) {
    case 'AVG':
      return translateEnum('stockAdjustmentValueSource', 'AVG')
    case 'LAST_EK':
      return translateEnum('stockAdjustmentValueSource', 'LAST_EK')
    case 'MANUAL':
      return translateEnum('stockAdjustmentValueSource', 'MANUAL')
    default:
      return translateEnum('stockAdjustmentValueSource', source)
  }
}

export function formatAttendanceEventType(type: string): string {
  return translateEnum('attendanceEventType', type)
}

export function formatAttendanceSource(source: string): string {
  return translateEnum('attendanceSource', source)
}

/** Localized label for a workshop member role (`enums:tenantMemberRole.<ROLE>`); an unknown role shows as sent. */
export function formatTenantMemberRole(role: string): string {
  return enumsT()(`tenantMemberRole.${role}`, { defaultValue: role })
}

export function formatImportEntityTypeLabel(entityType: ImplementedImportEntityType): string {
  return translateEnum('importEntityType', entityType)
}

export function formatImportFieldLabel(entityType: ImportEntityTypeUi, fieldKey: string): string {
  const segment = importFieldSegmentForEntity(entityType)
  return translateEnum('importField', segment, fieldKey)
}

export function formatDataTableColumnId(columnId: string): string {
  return translateEnum('dataTableColumn', columnId as DataTableColumnId)
}
