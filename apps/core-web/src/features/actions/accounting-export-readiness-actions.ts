import { CalendarClock, CalendarDays, FileDown, FileSpreadsheet, FilterX, Hand, Hash, ListPlus, Lock, LockOpen, Undo2 } from 'lucide-react'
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

/** `month` is "Dezember 2026"; `monthName` and `nextMonthName` go into a sentence without the year. */
export type MonthEndRecord = {
  month: string
  monthName: string
  nextMonthName: string
  lockDateLabel: string
  /** Months that open again for everyone; empty while none is in closing. */
  reopened: string
  details?: ReactNode
}

/** The steps of a month on the readiness page (AUT-4901): begin closing, lock for good (AUT-2891), or open it again. */
export function createMonthEndActions(t: TFunction<'finance'>) {
  const isAllowed: EntityActionDefinition<MonthEndRecord, object>['isAllowed'] = (access) => can(access, 'finance.lock_date.advance')
  const named = (key: 'begin' | 'lock') => ({ month }: MonthEndRecord) =>
    t('accountingExportReadiness.monthEnd.named', { month, action: t(`accountingExportReadiness.monthEnd.${key}.action`) })
  const begin: EntityActionDefinition<MonthEndRecord, { beginClosing: () => void }> = {
    id: ids.accountingExportReadinessBeginClosing,
    kind: 'run',
    label: t('accountingExportReadiness.monthEnd.begin.action'),
    labelFor: named('begin'),
    icon: CalendarClock,
    confirm: (record) => ({
      title: named('begin')(record),
      description: t('accountingExportReadiness.monthEnd.begin.confirm', { month: record.monthName, nextMonth: record.nextMonthName }),
      confirmLabel: t('accountingExportReadiness.monthEnd.begin.action'),
      cancelLabel: t('actions.cancel'),
    }),
    isAllowed,
    isEnabled: () => true,
    run: (_record, { beginClosing }) => beginClosing(),
  }
  const lock: EntityActionDefinition<MonthEndRecord, { closeMonth: () => void }> = {
    id: ids.accountingExportReadinessCloseMonth,
    kind: 'run',
    label: t('accountingExportReadiness.monthEnd.lock.action'),
    labelFor: named('lock'),
    icon: Lock,
    confirm: (record) => ({
      details: record.details,
      title: named('lock')(record),
      description: t('accountingExportReadiness.monthEnd.lock.confirm', { date: record.lockDateLabel }),
      confirmLabel: t('accountingExportReadiness.monthEnd.lock.action'),
      cancelLabel: t('actions.cancel'),
    }),
    isAllowed,
    isEnabled: () => true,
    run: (_record, { closeMonth }) => closeMonth(),
  }
  const reopen: EntityActionDefinition<MonthEndRecord, { reopenMonth: (reason: string) => void }> = {
    id: ids.accountingExportReadinessReopenMonth,
    kind: 'run',
    label: t('accountingExportReadiness.monthEnd.reopen.action'),
    icon: LockOpen,
    confirm: ({ reopened }) => ({
      title: t('accountingExportReadiness.monthEnd.reopen.action'),
      description: t('accountingExportReadiness.monthEnd.reopen.confirm', { months: reopened }),
      confirmLabel: t('accountingExportReadiness.monthEnd.reopen.confirmButton'),
      cancelLabel: t('actions.cancel'),
      reason: {
        label: t('accountingExportReadiness.monthEnd.reopen.reason'),
        maxLength: 500,
        required: true,
        missing: t('accountingExportReadiness.monthEnd.reopen.reasonMissing'),
      },
    }),
    isAllowed,
    isEnabled: ({ reopened }) => reopened !== '',
    run: (_record, { reopenMonth }, input) => reopenMonth(input?.reason ?? ''),
  }
  return { begin, lock, reopen }
}

/** A row of "not in the booking file"; `label` names kind and month for the Cmd+K entry. */
export type NotExportedEntry = { key: string; label: string }

type NotExportedActionDefinition<TEntry extends NotExportedEntry> = EntityActionDefinition<
  { entries: TEntry[] },
  { run: (entry: TEntry) => void }
>

/** The row button passes its one row; Cmd+K passes every row on screen and lists them as entries. */
function notExportedAction<TEntry extends NotExportedEntry>(
  base: Pick<NotExportedActionDefinition<TEntry>, 'id' | 'label' | 'icon' | 'isAllowed'>,
): NotExportedActionDefinition<TEntry> {
  return {
    ...base,
    kind: 'run',
    isEnabled: ({ entries }) => entries.length > 0,
    children: ({ entries }, { run }) =>
      entries.map((entry) => ({ id: `${base.id}.${entry.key}`, label: entry.label, run: () => run(entry) })),
    run: ({ entries }, { run }) => run(entries[0]),
  }
}

/** One action for the whole list on screen, not one per row. */
function notExportedListAction<TEntry extends NotExportedEntry>(
  base: Pick<NotExportedActionDefinition<TEntry>, 'id' | 'label' | 'icon' | 'isAllowed'>,
): NotExportedActionDefinition<TEntry> {
  return { ...base, kind: 'run', isEnabled: ({ entries }) => entries.length > 0, run: ({ entries }, { run }) => run(entries[0]) }
}

/** "Booked by hand" marks of the events that are not in the booking file, and their CSV (AUT-4527). */
export function createNotExportedActions<TEntry extends NotExportedEntry>(t: TFunction<'finance'>) {
  return {
    mark: notExportedAction<TEntry>({
      id: ids.accountingExportReadinessMarkByHand,
      label: t('accountingExportReadiness.notExported.mark'),
      icon: Hand,
      isAllowed: (access) => can(access, 'accounting_export.create'),
    }),
    unmark: notExportedAction<TEntry>({
      id: ids.accountingExportReadinessUnmarkByHand,
      label: t('accountingExportReadiness.notExported.unmark'),
      icon: Undo2,
      isAllowed: (access) => can(access, 'accounting_export.create'),
    }),
    csv: notExportedAction<TEntry>({
      id: ids.accountingExportReadinessNotExportedCsv,
      label: t('accountingExportReadiness.notExported.csv'),
      icon: FileSpreadsheet,
      isAllowed: (access) => can(access, 'accounting_export.read'),
    }),
    allCsv: notExportedListAction<TEntry>({
      id: ids.accountingExportReadinessNotExportedAllCsv,
      label: t('accountingExportReadiness.notExported.allCsv'),
      icon: FileSpreadsheet,
      isAllowed: (access) => can(access, 'accounting_export.read'),
    }),
  }
}
