import { CalendarDays, FileDown, FilterX } from 'lucide-react'
import type { TFunction } from 'i18next'
import { can } from '@/access/access'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

/** Page-only empty-state actions; the page itself is already gated, so any member who sees it may run them. */
export function createAccountingExportReadinessEmptyActions(t: TFunction<'finance'>): {
  currentMonth: EntityActionDefinition<object, { showCurrentMonth: () => void }>
  resetFilters: EntityActionDefinition<object, { resetFilters: () => void }>
} {
  return {
    currentMonth: {
      id: ids.accountingExportReadinessCurrentMonth,
      kind: 'run',
      label: t('accountingExportReadiness.currentMonth'),
      icon: CalendarDays,
      isAllowed: () => true,
      isEnabled: () => true,
      run: (_record, { showCurrentMonth }) => showCurrentMonth(),
    },
    resetFilters: {
      id: ids.accountingExportReadinessResetFilters,
      kind: 'run',
      label: t('accountingExportReadiness.resetFilters'),
      icon: FilterX,
      isAllowed: () => true,
      isEnabled: () => true,
      run: (_record, { resetFilters }) => resetFilters(),
    },
  }
}

/** "Export erstellen" of the readiness page: opens preview, confirmation and download. */
export function createAccountingExportCreateAction(
  t: TFunction<'finance'>,
): EntityActionDefinition<{ exportable: boolean }, { createExport: () => void }> {
  return {
    id: ids.accountingExportReadinessCreateExport,
    kind: 'run',
    label: t('actions.createExport'),
    icon: FileDown,
    isAllowed: (access) => can(access, 'accounting_export.create'),
    isEnabled: ({ exportable }) => exportable,
    run: (_record, { createExport }) => createExport(),
  }
}
