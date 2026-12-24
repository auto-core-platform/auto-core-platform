import { CalendarDays, FileDown, FilterX, Hash, ListPlus, Lock } from 'lucide-react'
import { canUpdateVendor } from './action-role-predicates'
import type { TFunction } from 'i18next'
import type { ReactNode } from 'react'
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

export type CloseMonthRecord = { month: string; lockDateLabel: string; details?: ReactNode }

/** Moves the lock date to the end of the previous month (AUT-2891); it cannot be moved back, so it asks first. */
export function createAccountingExportCloseMonthAction(
  t: TFunction<'finance'>,
): EntityActionDefinition<CloseMonthRecord, { closeMonth: () => void }> {
  return {
    id: ids.accountingExportReadinessCloseMonth,
    kind: 'run',
    label: t('accountingExportReadiness.closeMonth.label'),
    labelFor: ({ month }) => t('accountingExportReadiness.closeMonth.action', { month }),
    icon: Lock,
    confirm: ({ month, lockDateLabel, details }) => ({
      details,
      title: t('accountingExportReadiness.closeMonth.action', { month }),
      description: t('accountingExportReadiness.closeMonth.confirm', { date: lockDateLabel }),
      confirmLabel: t('accountingExportReadiness.closeMonth.confirmButton'),
      cancelLabel: t('actions.cancel'),
    }),
    isAllowed: (access) => can(access, 'finance.lock_date.advance'),
    isEnabled: () => true,
    run: (_record, { closeMonth }) => closeMonth(),
  }
}
