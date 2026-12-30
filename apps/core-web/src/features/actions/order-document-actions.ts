import { Camera, Download, FilePlus2, RotateCcw, Trash2, type LucideIcon } from 'lucide-react'
import type { TFunction } from 'i18next'

import { can, type Access } from '@/access/access'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'
import { sanitizeActionIdSegment } from './work-order-row-actions'

export type OrderDocumentAddContext = {
  pickFiles: () => void
  openCamera: () => void
}

export type OrderDocumentRowContext = {
  open: () => void
  remove: () => void
  restore: () => void
}

/** Who may see and who may change the files; the order and the vehicle file ask for their own rights. */
export type FilePermissions = { read: Parameters<typeof can>[1]; write: Parameters<typeof can>[1] }

export const ORDER_FILE_PERMISSIONS: FilePermissions = { read: 'workshop.order.read', write: 'workshop.order.update' }
export const VEHICLE_FILE_PERMISSIONS: FilePermissions = { read: 'vehicle.read', write: 'vehicle.update' }

type AddAction = EntityActionDefinition<{ id: string }, OrderDocumentAddContext>
type RowAction = EntityActionDefinition<{ id: string }, OrderDocumentRowContext>

/** AUT-4038: adding files to a workshop order or vehicle, by file picker or camera. */
export function createOrderDocumentAddActions(t: TFunction<'workshop'>, { write }: FilePermissions = ORDER_FILE_PERMISSIONS) {
  const add: AddAction = {
    id: ids.orderDocumentAdd,
    kind: 'run',
    label: t('orderDocuments.add'),
    icon: FilePlus2,
    isAllowed: (access) => can(access, write),
    isEnabled: () => true,
    run: (_record, context) => context.pickFiles(),
  }
  const camera: AddAction = {
    id: ids.orderDocumentCamera,
    kind: 'run',
    label: t('orderDocuments.camera'),
    icon: Camera,
    isAllowed: (access) => can(access, write),
    isEnabled: () => true,
    run: (_record, context) => context.openCamera(),
  }
  return [add, camera] as const
}

/** The actions of one file row. Delete needs no confirm: the row offers "undo". */
export function createOrderDocumentRowActions(t: TFunction<'workshop'>, { read, write }: FilePermissions = ORDER_FILE_PERMISSIONS) {
  const open: RowAction = {
    id: ids.orderDocumentOpen,
    kind: 'run',
    label: t('orderDocuments.download'),
    icon: Download,
    isAllowed: (access) => can(access, read),
    isEnabled: () => true,
    run: (_record, context) => context.open(),
  }
  const remove: RowAction = {
    id: ids.orderDocumentDelete,
    kind: 'run',
    label: t('orderDocuments.delete'),
    icon: Trash2,
    isAllowed: (access) => can(access, write),
    isEnabled: () => true,
    run: (_record, context) => context.remove(),
  }
  const restore: RowAction = {
    id: ids.orderDocumentRestore,
    kind: 'run',
    label: t('orderDocuments.undo'),
    icon: RotateCcw,
    isAllowed: (access) => can(access, write),
    isEnabled: () => true,
    run: (_record, context) => context.restore(),
  }
  return [open, remove, restore] as const
}

export type OrderFileTarget = { id: string; source: 'document' | 'photo'; name: string; downloadName: string }

export type OrderDocumentFilesContext = {
  open: (file: OrderFileTarget) => void
  remove: (documentId: string) => void
  restore: (documentId: string) => void
}

type FilesAction = EntityActionDefinition<{ id: string }, OrderDocumentFilesContext>

/**
 * Download, delete and undo in Cmd+K: each lists the files of the order. The child ids extend the ids of the row
 * buttons.
 */
export function createOrderDocumentFileActions(
  t: TFunction<'workshop'>,
  files: { open: OrderFileTarget[]; remove: OrderFileTarget[]; restore: OrderFileTarget[] },
  { read, write }: FilePermissions = ORDER_FILE_PERMISSIONS,
): FilesAction[] {
  const list = (
    base: { id: string; label: string; icon: LucideIcon; isAllowed: (access: Access) => boolean },
    targets: OrderFileTarget[],
    run: (file: OrderFileTarget, context: OrderDocumentFilesContext) => void,
  ): FilesAction => ({
    ...base,
    kind: 'run',
    isEnabled: () => targets.length > 0,
    whenUnavailable: 'hide',
    children: targets.map((file) => ({
      id: `${base.id}.${sanitizeActionIdSegment(file.id)}`,
      label: file.name,
      icon: base.icon,
      run: (_record, context) => run(file, context),
    })),
    run: () => {},
  })
  return [
    list(
      { id: ids.orderDocumentOpen, label: t('orderDocuments.downloadFile'), icon: Download, isAllowed: (access) => can(access, read) },
      files.open,
      (file, context) => context.open(file),
    ),
    list(
      { id: ids.orderDocumentDelete, label: t('orderDocuments.deleteFile'), icon: Trash2, isAllowed: (access) => can(access, write) },
      files.remove,
      (file, context) => context.remove(file.id),
    ),
    list(
      { id: ids.orderDocumentRestore, label: t('orderDocuments.restoreFile'), icon: RotateCcw, isAllowed: (access) => can(access, write) },
      files.restore,
      (file, context) => context.restore(file.id),
    ),
  ]
}
