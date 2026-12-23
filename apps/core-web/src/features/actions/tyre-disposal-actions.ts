import type { TFunction } from 'i18next'
import { Ban, FileUp, Trash2, Undo2 } from 'lucide-react'
import { can, type Access } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type TyreDisposalActionRecord = {
  id: string
  /** Marked for disposal after verbal consent, still in storage. */
  pending: boolean
  canComplete: boolean
  disposed: boolean
  canRevert: boolean
}

export type TyreDisposalActionContext = {
  object: () => void
  complete: () => void
  revert: () => void
  pickProof: () => void
}

export type TyreDisposalActionDefinition = EntityActionDefinition<TyreDisposalActionRecord, TyreDisposalActionContext>

const mayDispose = (access: Access) => can(access, 'tyre.set.dispose')

export function createTyreDisposalActions(t: TFunction<'inventory'>, revertAsManager: boolean) {
  return {
    objection: {
      id: ENTITY_ACTION_IDS.tyreSetDisposalObjection,
      kind: 'run',
      label: t('tyreStorage.disposal.objection'),
      icon: Ban,
      isAllowed: mayDispose,
      isEnabled: (record) => record.pending,
      run: (_record, context) => context.object(),
    },
    complete: {
      id: ENTITY_ACTION_IDS.tyreSetDisposalComplete,
      kind: 'run',
      label: t('tyreStorage.disposal.completeNow'),
      icon: Trash2,
      isAllowed: mayDispose,
      isEnabled: (record) => record.pending && record.canComplete,
      whenUnavailable: (record) => (record.pending ? 'disable' : 'hide'),
      run: (_record, context) => context.complete(),
    },
    revert: {
      id: ENTITY_ACTION_IDS.tyreSetDisposalRevert,
      kind: 'run',
      label: t(revertAsManager ? 'tyreStorage.disposal.reinstate' : 'tyreStorage.disposal.undo'),
      icon: Undo2,
      isAllowed: mayDispose,
      isEnabled: (record) => record.canRevert,
      run: (_record, context) => context.revert(),
    },
    proof: {
      id: ENTITY_ACTION_IDS.tyreSetDisposerProof,
      kind: 'run',
      label: t('tyreStorage.disposal.addProof'),
      icon: FileUp,
      isAllowed: mayDispose,
      isEnabled: (record) => record.disposed,
      run: (_record, context) => context.pickProof(),
    },
  } satisfies Record<string, TyreDisposalActionDefinition>
}
