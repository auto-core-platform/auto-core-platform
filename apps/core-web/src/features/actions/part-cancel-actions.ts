import type { TFunction } from 'i18next'
import { Ban, Check, ClipboardCopy, PackageMinus, Send, Shuffle, Trash2, Undo2, Warehouse, X, type LucideIcon } from 'lucide-react'

import { can, canAny, type Access } from '@/access/access'
import { ENTITY_ACTION_IDS } from './entity-action'
import type { RunAction } from './RunActionButton'

const mayPurchase = (access: Access) => can(access, 'parts.requisition.purchase')

function action(
  id: string,
  label: string,
  icon: LucideIcon,
  kind: 'run' | 'dialog' = 'run',
  isAllowed: (access: Access) => boolean = mayPurchase,
): RunAction {
  return {
    id,
    kind,
    label,
    icon,
    isAllowed,
    isEnabled: (record) => record.enabled,
    whenUnavailable: 'disable',
    run: (_record, { run }) => run(),
  }
}

/** AUT-4593: the buttons of a part on order whose job or customer order is gone. */
export function createPartCancelActions(t: TFunction<'finance'>) {
  return {
    remove: action(ENTITY_ACTION_IDS.partCancelRemove, t('partCancel.remove'), Trash2),
    request: action(ENTITY_ACTION_IDS.partCancelRequest, t('partCancel.request'), Ban, 'dialog'),
    send: action(ENTITY_ACTION_IDS.partCancelSend, t('partCancel.send'), Send),
    copy: action(ENTITY_ACTION_IDS.partCancelCopy, t('partCancel.copy'), ClipboardCopy),
    keepStock: action(ENTITY_ACTION_IDS.partCancelKeepStock, t('partCancel.keepStock'), Warehouse),
    reassign: action(ENTITY_ACTION_IDS.partCancelReassign, t('partCancel.reassign'), Shuffle),
    returnAfterArrival: action(ENTITY_ACTION_IDS.partCancelReturn, t('partCancel.return'), Undo2),
    confirm: action(ENTITY_ACTION_IDS.partCancelConfirm, t('partCancel.confirmed'), Check, 'dialog'),
    reject: action(ENTITY_ACTION_IDS.partCancelReject, t('partCancel.rejected'), X, 'dialog'),
    saveAnswer: action(ENTITY_ACTION_IDS.partCancelSaveAnswer, t('partCancel.save'), Check),
    close: action(ENTITY_ACTION_IDS.partCancelClose, t('partCancel.done'), Check),
    // Removing the line is part of editing the job or order, not a purchasing action.
    removeLine: action(ENTITY_ACTION_IDS.partCancelRemoveLine, t('partCancel.removeLine'), PackageMinus, 'run', (access) =>
      canAny(access, ['workshop.order.update', 'sales.order.update', 'sales.order.create']),
    ),
  }
}
