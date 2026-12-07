import type { TFunction } from 'i18next'
import { Ban, Check, ClipboardCheck, Play, Plus, Printer } from 'lucide-react'

import { can } from '@/access/access'
import type { InventoryCount, InventoryCountAction, InventoryCountStatus } from '@/api/inventory-counts'
import { uncountedLineCount } from '@/pages/inventory-counts/inventory-count-logic'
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
  print: () => void
}

const CANCELLABLE: readonly InventoryCountStatus[] = ['DRAFT', 'OPEN', 'COUNTING', 'COMPLETED']

/** Status moves of a count. Open and cancel need `stock.count`; complete and post need `stock.adjust` (the server checks again). */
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
      run: (count, context) => (uncountedLineCount(count.lines) > 0 ? context.openComplete() : context.run('complete')),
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
      id: ENTITY_ACTION_IDS.inventoryCountCancel,
      kind: 'run',
      label: t('inventoryCounts.actions.cancel'),
      icon: Ban,
      destructive: true,
      confirm: {
        title: t('inventoryCounts.cancelConfirm.title'),
        description: t('inventoryCounts.cancelConfirm.description'),
        confirmLabel: t('inventoryCounts.cancelConfirm.confirm'),
      },
      isAllowed: (access) => can(access, 'stock.count'),
      isEnabled: (count) => CANCELLABLE.includes(count.status),
      run: (_count, context) => context.run('cancel'),
    },
  ]
}
