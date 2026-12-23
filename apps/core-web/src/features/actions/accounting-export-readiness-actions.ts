import { CalendarDays, FilterX, ListPlus } from 'lucide-react'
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

/** Adds the missing revenue account of an issued invoice; the row and Cmd+K open the same dialog (AUT-2899). */
export function createAccountingAllocationBackfillAction(
  t: TFunction<'finance'>,
): EntityActionDefinition<object, { openBackfill: () => void }> {
  return {
    id: ids.accountingExportReadinessBackfillAccount,
    kind: 'run',
    label: t('accountingExportReadiness.missingAccount.action'),
    icon: ListPlus,
    isAllowed: (access) => can(access, 'accounting_export.create'),
    isEnabled: () => true,
    run: (_record, { openBackfill }) => openBackfill(),
  }
}
