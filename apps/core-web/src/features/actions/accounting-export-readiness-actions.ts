import { CalendarDays, FilterX, Hash } from 'lucide-react'
import { canUpdateVendor } from './action-role-predicates'
import type { TFunction } from 'i18next'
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

export type CreditorAccountVendor = { id: string; name: string }

/**
 * "Enter creditor account" (AUT-2890). The row button passes its one supplier; Cmd+K passes every
 * blocked supplier on screen and lists them as entries.
 */
export function createSetCreditorAccountAction(
  t: TFunction<'finance'>,
): EntityActionDefinition<{ vendors: CreditorAccountVendor[] }, { open: (vendor: CreditorAccountVendor) => void }> {
  return {
    id: ids.accountingExportReadinessSetCreditorAccount,
    kind: 'dialog',
    label: t('accountingExportReadiness.creditorAccount.action'),
    icon: Hash,
    isAllowed: canUpdateVendor,
    isEnabled: ({ vendors }) => vendors.length > 0,
    children: ({ vendors }, { open }) =>
      vendors.map((vendor) => ({
        id: `${ids.accountingExportReadinessSetCreditorAccount}.${vendor.id}`,
        label: vendor.name,
        run: () => open(vendor),
      })),
    run: ({ vendors }, { open }) => open(vendors[0]),
  }
}
