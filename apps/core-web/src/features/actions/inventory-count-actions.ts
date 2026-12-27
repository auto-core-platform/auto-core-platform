import type { TFunction } from 'i18next'
import { Ban, Check, ListChecks, X, CheckCheck, ClipboardCheck, Download, FileText, Play, Plus, Printer, RotateCcw, Trash2 } from 'lucide-react'

import { can } from '@/access/access'
import type { InventoryCount, InventoryCountAction, InventoryCountLine, InventoryCountStatus } from '@/api/inventory-counts'
import { uncountedLineCount, unfinishedCounters } from '@/pages/inventory-counts/inventory-count-logic'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type InventoryCountCreateContext = {
  openCreate: () => void
}

export function createInventoryCountCreateAction(
  t: TFunction<'inventory'>,
): EntityActionDefinition<{ id: string }, InventoryCountCreateContext> {
  return {
    id: ENTITY_ACTION_IDS.inventoryCountCreate,
    kind: 'dialog',
    label: t('inventoryCounts.list.newCount'),
    icon: Plus,
    isAllowed: (access) => can(access, 'stock.count'),
    isEnabled: () => true,
    run: (_record, { openCreate }) => {
      openCreate()
    },
  }
}

export type InventoryCountDetailContext = {
  run: (action: InventoryCountAction) => void
  openComplete: () => void
  openPost: () => void
  openCancel: () => void
  print: () => void
  exportProtocol: () => void
  printProtocol: () => void
}

/** Before review: a counter (`stock.count`) may cancel. A completed count waits for `stock.adjust` (server checks again). */
/** Shared by both cancel actions; the dialog asks for the mandatory reason. */
const CANCEL_ACTION = {
  kind: 'dialog',
  icon: Ban,
  destructive: false,
  run: (_count: InventoryCount, context: InventoryCountDetailContext) => context.openCancel(),
} as const

const CANCELLABLE: readonly InventoryCountStatus[] = ['DRAFT', 'OPEN', 'COUNTING']

/** AUT-3164: a protocol exists once counting is over. */
const hasProtocol = (count: InventoryCount) => (count.status === 'COMPLETED' || count.status === 'POSTED') && count.lines.length > 0

/** Status moves of a count. Open and cancel (before review) need `stock.count`; complete, post and cancelling a completed count need `stock.adjust` (the server checks again). */
export function createInventoryCountDetailActions(
  t: TFunction<'inventory'>,
): EntityActionDefinition<InventoryCount, InventoryCountDetailContext>[] {
  return [
    {
      id: ENTITY_ACTION_IDS.inventoryCountOpen,
      kind: 'run',
      label: t('inventoryCounts.actions.open'),
      icon: Play,
      isAllowed: (access) => can(access, 'stock.count'),
      isEnabled: (count) => count.status === 'DRAFT',
      run: (_count, context) => context.run('open'),
    },
    {
      id: ENTITY_ACTION_IDS.inventoryCountComplete,
      kind: 'run',
      label: t('inventoryCounts.actions.complete'),
      icon: Check,
      isAllowed: (access) => can(access, 'stock.adjust'),
      isEnabled: (count) => count.status === 'COUNTING',
      run: (count, context) =>
        uncountedLineCount(count.lines) > 0 || unfinishedCounters(count).length > 0 ? context.openComplete() : context.run('complete'),
    },
    {
      id: ENTITY_ACTION_IDS.inventoryCountPost,
      kind: 'dialog',
      label: t('inventoryCounts.actions.post'),
      icon: ClipboardCheck,
      isAllowed: (access) => can(access, 'stock.adjust'),
      isEnabled: (count) => count.status === 'COMPLETED',
      run: (_count, context) => context.openPost(),
    },
    {
      id: ENTITY_ACTION_IDS.inventoryCountPrint,
      kind: 'run',
      label: t('inventoryCounts.actions.print'),
      icon: Printer,
      isAllowed: (access) => can(access, 'stock.count'),
      isEnabled: (count) => count.lines.length > 0,
      run: (_count, context) => context.print(),
    },
    {
      id: ENTITY_ACTION_IDS.inventoryCountExport,
      kind: 'run',
      label: t('inventoryCounts.actions.export'),
      icon: Download,
      isAllowed: (access) => can(access, 'stock.count.read'),
      isEnabled: hasProtocol,
      run: (_count, context) => context.exportProtocol(),
    },
    {
      id: ENTITY_ACTION_IDS.inventoryCountProtocolPrint,
      kind: 'run',
      label: t('inventoryCounts.actions.protocolPdf'),
      icon: FileText,
      isAllowed: (access) => can(access, 'stock.count.read'),
      isEnabled: hasProtocol,
      run: (_count, context) => context.printProtocol(),
    },
    {
      ...CANCEL_ACTION,
      id: ENTITY_ACTION_IDS.inventoryCountCancel,
      label: t('inventoryCounts.actions.cancel'),
      isAllowed: (access) => can(access, 'stock.count'),
      isEnabled: (count) => CANCELLABLE.includes(count.status),
    },
    {
      ...CANCEL_ACTION,
      id: ENTITY_ACTION_IDS.inventoryCountCancelCompleted,
      label: t('inventoryCounts.actions.cancel'),
      isAllowed: (access) => can(access, 'stock.adjust'),
      isEnabled: (count) => count.status === 'COMPLETED',
    },
  ]
}

export type InventoryCountAddLineContext = {
  openAddLine: () => void
}

/** Adds an item the system has no stock for in a bin to a running count (header button and Cmd+K). */
export function createInventoryCountAddLineAction(
  t: TFunction<'inventory'>,
): EntityActionDefinition<Pick<InventoryCount, 'id' | 'status'>, InventoryCountAddLineContext> {
  return {
    id: ENTITY_ACTION_IDS.inventoryCountAddLine,
    kind: 'dialog',
    label: t('inventoryCounts.actions.addLine'),
    icon: Plus,
    isAllowed: (access) => can(access, 'stock.count'),
    isEnabled: (count) => count.status === 'OPEN' || count.status === 'COUNTING',
    run: (_count, context) => context.openAddLine(),
  }
}

export type InventoryCountLineContext = {
  requestRecount: (lineId: string) => void
}

/** Sends one line of a completed count back for a recount; needs `stock.adjust` like completing (the server checks again). */
export function createInventoryCountLineRecountAction(
  t: TFunction<'inventory'>,
): EntityActionDefinition<InventoryCountLine, InventoryCountLineContext> {
  return {
    id: ENTITY_ACTION_IDS.inventoryCountLineRecount,
    kind: 'run',
    label: t('inventoryCounts.detail.requestRecount'),
    icon: RotateCcw,
    isAllowed: (access) => can(access, 'stock.adjust'),
    isEnabled: (line) => !line.recountRequested,
    run: (line, context) => context.requestRecount(line.id),
  }
}

/** Palette entries of a count's visible lines: the same recount action, one entry per line, named "SKU @ bin". */
export function createInventoryCountLineRecountPaletteActions(
  t: TFunction<'inventory'>,
  lines: readonly InventoryCountLine[],
): EntityActionDefinition<Pick<InventoryCount, 'id' | 'status'>, InventoryCountLineContext>[] {
  const base = createInventoryCountLineRecountAction(t)
  return lines.map((line) => ({
    id: `${base.id}.${line.id}`,
    kind: 'run',
    label: `${base.label}: ${line.sku} @ ${line.locationCode}`,
    icon: base.icon,
    isAllowed: base.isAllowed,
    isEnabled: (count) => count.status === 'COMPLETED' && base.isEnabled(line),
    run: (_count, context) => context.requestRecount(line.id),
  }))
}

export type InventoryCountRecountSelectionRecord = { id: string; selectedCount: number; differenceCount: number }
export type InventoryCountRecountSelectionContext = {
  selectDifferences: () => void
  clearSelection: () => void
  requestSelected: () => void
}

/** Bulk recount of a completed count (select all differences, clear, send the selection back); needs `stock.adjust` like the single-line recount. */
export function createInventoryCountRecountSelectionActions(
  t: TFunction<'inventory'>,
): Record<'selectDifferences' | 'clearSelection' | 'requestSelected', EntityActionDefinition<InventoryCountRecountSelectionRecord, InventoryCountRecountSelectionContext>> {
  const isAllowed = (access: Parameters<typeof can>[0]) => can(access, 'stock.adjust')
  return {
    selectDifferences: {
      id: ENTITY_ACTION_IDS.inventoryCountRecountSelectDifferences,
      kind: 'run',
      label: t('inventoryCounts.detail.selectDifferences'),
      icon: ListChecks,
      isAllowed,
      isEnabled: (record) => record.differenceCount > 0,
      whenUnavailable: 'disable',
      run: (_record, context) => context.selectDifferences(),
    },
    clearSelection: {
      id: ENTITY_ACTION_IDS.inventoryCountRecountClearSelection,
      kind: 'run',
      label: t('inventoryCounts.detail.clearSelection'),
      icon: X,
      isAllowed,
      isEnabled: (record) => record.selectedCount > 0,
      run: (_record, context) => context.clearSelection(),
    },
    requestSelected: {
      id: ENTITY_ACTION_IDS.inventoryCountRecountSelected,
      kind: 'run',
      label: t('inventoryCounts.detail.recountSelectedNone'),
      labelFor: (record) =>
        record.selectedCount === 0
          ? t('inventoryCounts.detail.recountSelectedNone')
          : t('inventoryCounts.detail.recountSelected', { count: record.selectedCount }),
      icon: RotateCcw,
      isAllowed,
      isEnabled: (record) => record.selectedCount > 0,
      whenUnavailable: 'disable',
      run: (_record, context) => context.requestSelected(),
    },
  }
}

export type InventoryCountFinishContext = {
  requestFinish: () => void
}

/** The counter reports their own count as finished (no status change); needs `stock.count` like entering counts (the server checks again). */
export function createInventoryCountFinishAction(
  t: TFunction<'inventory'>,
): EntityActionDefinition<Pick<InventoryCount, 'id' | 'status'>, InventoryCountFinishContext> {
  return {
    id: ENTITY_ACTION_IDS.inventoryCountFinish,
    kind: 'run',
    label: t('inventoryCounts.actions.finish'),
    icon: CheckCheck,
    isAllowed: (access) => can(access, 'stock.count'),
    isEnabled: (count) => count.status === 'OPEN' || count.status === 'COUNTING',
    run: (_count, context) => context.requestFinish(),
  }
}

export type InventoryCountDiscardContext = {
  discard: (entryId: string) => void
}

type UnsavedEntry = { id: string; sku: string; locationCode: string }

/** Drops a quantity the server refused; it only exists on this device (AUT-3167). */
export function createInventoryCountDiscardUnsavedAction(
  t: TFunction<'inventory'>,
): EntityActionDefinition<UnsavedEntry, InventoryCountDiscardContext> {
  return {
    id: ENTITY_ACTION_IDS.inventoryCountDiscardUnsaved,
    kind: 'run',
    label: t('inventoryCounts.queue.discard'),
    icon: Trash2,
    isAllowed: (access) => can(access, 'stock.count'),
    isEnabled: () => true,
    run: (entry, context) => context.discard(entry.id),
  }
}

/** Palette entries of the refused quantities, one per entry, named "SKU @ bin". */
export function createInventoryCountDiscardUnsavedPaletteActions(
  t: TFunction<'inventory'>,
  entries: readonly UnsavedEntry[],
): EntityActionDefinition<{ id: string }, InventoryCountDiscardContext>[] {
  const base = createInventoryCountDiscardUnsavedAction(t)
  return entries.map((entry) => ({
    id: `${base.id}.${entry.id}`,
    kind: 'run',
    label: `${base.label}: ${entry.sku} @ ${entry.locationCode}`,
    icon: base.icon,
    isAllowed: base.isAllowed,
    isEnabled: () => true,
    run: (_count, context) => context.discard(entry.id),
  }))
}
