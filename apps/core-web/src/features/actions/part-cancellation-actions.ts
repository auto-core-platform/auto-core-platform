import type { TFunction } from 'i18next'
import { Ban, Check, CheckCheck, Shuffle, Undo2, Warehouse, X, type LucideIcon } from 'lucide-react'

import { can, type Access } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import type { PageControlRecord, RunContext } from './page-control-actions'

type CancellationAction = EntityActionDefinition<PageControlRecord, RunContext>

const mayPurchase = (access: Access) => can(access, 'parts.requisition.purchase')

function cancellationAction(id: string, label: string, icon: LucideIcon, kind: 'run' | 'dialog'): CancellationAction {
  return {
    id,
    kind,
    label,
    icon,
    isAllowed: mayPurchase,
    isEnabled: (record) => record.enabled,
    whenUnavailable: 'disable',
    run: (_record, { run }) => run(),
  }
}

/** AUT-4593: parts on order that are no longer needed. */
export const createPartCancellationRequestAction = (t: TFunction<'finance'>): CancellationAction =>
  cancellationAction(ENTITY_ACTION_IDS.partCancellationRequest, t('partCancellation.request'), Ban, 'dialog')

/** AUT-3293: the same request, started from the order line. */
export const createPartCancellationLineAction = (t: TFunction<'finance'>): CancellationAction =>
  cancellationAction(ENTITY_ACTION_IDS.partCancellationLine, t('partCancellation.lineCancel'), Ban, 'dialog')

export const createPartCancellationDropDraftAction = (t: TFunction<'finance'>): CancellationAction =>
  cancellationAction(ENTITY_ACTION_IDS.partCancellationDropDraft, t('partCancellation.dropDraft'), Ban, 'run')

export const createPartCancellationKeepAction = (t: TFunction<'finance'>): CancellationAction =>
  cancellationAction(ENTITY_ACTION_IDS.partCancellationKeep, t('partCancellation.keep'), Warehouse, 'run')

export const createPartCancellationReturnAction = (t: TFunction<'finance'>): CancellationAction =>
  cancellationAction(ENTITY_ACTION_IDS.partCancellationReturn, t('partCancellation.returnLater'), Undo2, 'run')

export const createPartCancellationReassignAction = (t: TFunction<'finance'>): CancellationAction =>
  cancellationAction(ENTITY_ACTION_IDS.partCancellationReassign, t('partCancellation.reassign'), Shuffle, 'dialog')

export const createPartCancellationConfirmedAction = (t: TFunction<'finance'>): CancellationAction =>
  cancellationAction(ENTITY_ACTION_IDS.partCancellationConfirmed, t('partCancellation.confirmed'), Check, 'dialog')

export const createPartCancellationRefusedAction = (t: TFunction<'finance'>): CancellationAction =>
  cancellationAction(ENTITY_ACTION_IDS.partCancellationRefused, t('partCancellation.refused'), X, 'dialog')

export const createPartCancellationDoneAction = (t: TFunction<'finance'>): CancellationAction =>
  cancellationAction(ENTITY_ACTION_IDS.partCancellationDone, t('partCancellation.done'), CheckCheck, 'run')
