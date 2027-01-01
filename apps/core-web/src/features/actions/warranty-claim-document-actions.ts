import { Download, FileArchive, FilePlus2, Trash2, type LucideIcon } from 'lucide-react'
import type { TFunction } from 'i18next'

import { can, type Access } from '@/access/access'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'
import { sanitizeActionIdSegment } from './work-order-row-actions'

export type ClaimFileTarget = { id: string; name: string }

export type ClaimDocumentContext = {
  pickFiles: () => void
  downloadAll: () => void
  open: (file: ClaimFileTarget) => void
  remove: (documentId: string) => void
}

type ClaimDocumentAction = EntityActionDefinition<{ id: string }, ClaimDocumentContext>

const mayRead = (access: Access) => can(access, 'warranty_claim.read')
const mayWrite = (access: Access) => can(access, 'warranty_claim.update')

/** One Cmd+K entry that lists the files; the child ids extend the ids of the row buttons. */
function perFile(
  base: { id: string; label: string; icon: LucideIcon; isAllowed: (access: Access) => boolean },
  targets: ClaimFileTarget[],
  run: (file: ClaimFileTarget, context: ClaimDocumentContext) => void,
): ClaimDocumentAction {
  return {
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
  }
}

/** AUT-4232: adding files to a claim and downloading all of them. */
export function createClaimDocumentActions(t: TFunction<'workshop'>, state: { open: boolean; hasFiles: boolean }) {
  const add: ClaimDocumentAction = {
    id: ids.warrantyClaimDocumentAdd,
    kind: 'run',
    label: t('warranty.documents.add'),
    icon: FilePlus2,
    isAllowed: mayWrite,
    isEnabled: () => state.open,
    run: (_record, context) => context.pickFiles(),
  }
  const downloadAll: ClaimDocumentAction = {
    id: ids.warrantyClaimDocumentDownloadAll,
    kind: 'run',
    label: t('warranty.documents.downloadAll'),
    icon: FileArchive,
    isAllowed: mayRead,
    isEnabled: () => state.hasFiles,
    run: (_record, context) => context.downloadAll(),
  }
  return [add, downloadAll] as const
}

/** The buttons of one file row. */
export function createClaimDocumentRowActions(t: TFunction<'workshop'>) {
  const open: ClaimDocumentAction = {
    id: ids.warrantyClaimDocumentOpen,
    kind: 'run',
    label: t('warranty.documents.download'),
    icon: Download,
    isAllowed: mayRead,
    isEnabled: () => true,
    run: (record, context) => context.open({ id: record.id, name: '' }),
  }
  const remove: ClaimDocumentAction = {
    id: ids.warrantyClaimDocumentDelete,
    kind: 'dialog',
    label: t('warranty.documents.delete'),
    icon: Trash2,
    isAllowed: mayWrite,
    isEnabled: () => true,
    run: (record, context) => context.remove(record.id),
  }
  return [open, remove] as const
}

export function createClaimDocumentFileActions(
  t: TFunction<'workshop'>,
  files: { open: ClaimFileTarget[]; remove: ClaimFileTarget[] },
): ClaimDocumentAction[] {
  return [
    perFile(
      { id: ids.warrantyClaimDocumentOpen, label: t('warranty.documents.downloadFile'), icon: Download, isAllowed: mayRead },
      files.open,
      (file, context) => context.open(file),
    ),
    perFile(
      { id: ids.warrantyClaimDocumentDelete, label: t('warranty.documents.deleteFile'), icon: Trash2, isAllowed: mayWrite },
      files.remove,
      (file, context) => context.remove(file.id),
    ),
  ]
}
