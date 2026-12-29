import { Camera, Download, FilePlus2, RotateCcw, Trash2 } from 'lucide-react'
import type { TFunction } from 'i18next'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type OrderDocumentAddContext = {
  pickFiles: () => void
  openCamera: () => void
}

export type OrderDocumentRowContext = {
  open: () => void
  remove: () => void
  restore: () => void
}

type AddAction = EntityActionDefinition<{ id: string }, OrderDocumentAddContext>
type RowAction = EntityActionDefinition<{ id: string }, OrderDocumentRowContext>

/** AUT-4038: adding files to a workshop order, by file picker or camera. */
export function createOrderDocumentAddActions(t: TFunction<'workshop'>) {
  const add: AddAction = {
    id: ids.orderDocumentAdd,
    kind: 'run',
    label: t('orderDocuments.add'),
    icon: FilePlus2,
    isAllowed: (access) => can(access, 'workshop.order.update'),
    isEnabled: () => true,
    run: (_record, context) => context.pickFiles(),
  }
  const camera: AddAction = {
    id: ids.orderDocumentCamera,
    kind: 'run',
    label: t('orderDocuments.camera'),
    icon: Camera,
    isAllowed: (access) => can(access, 'workshop.order.update'),
    isEnabled: () => true,
    run: (_record, context) => context.openCamera(),
  }
  return [add, camera] as const
}

/** The actions of one file row. Delete needs no confirm: the row offers "undo". */
export function createOrderDocumentRowActions(t: TFunction<'workshop'>) {
  const open: RowAction = {
    id: ids.orderDocumentOpen,
    kind: 'run',
    label: t('orderDocuments.download'),
    icon: Download,
    isAllowed: (access) => can(access, 'workshop.order.read'),
    isEnabled: () => true,
    run: (_record, context) => context.open(),
  }
  const remove: RowAction = {
    id: ids.orderDocumentDelete,
    kind: 'run',
    label: t('orderDocuments.delete'),
    icon: Trash2,
    isAllowed: (access) => can(access, 'workshop.order.update'),
    isEnabled: () => true,
    run: (_record, context) => context.remove(),
  }
  const restore: RowAction = {
    id: ids.orderDocumentRestore,
    kind: 'run',
    label: t('orderDocuments.undo'),
    icon: RotateCcw,
    isAllowed: (access) => can(access, 'workshop.order.update'),
    isEnabled: () => true,
    run: (_record, context) => context.restore(),
  }
  return [open, remove, restore] as const
}
