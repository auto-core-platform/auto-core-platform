import { Ban, Download, FileText, ListChecks, Save, Send, ShieldOff, Stamp, Undo2, X } from 'lucide-react'
import type { TFunction } from 'i18next'
import { can, type Access } from '@/access/access'
import type { DunningNotice } from '@/api/dunning'
import { ENTITY_ACTION_IDS as ids, type EntityActionChild, type EntityActionDefinition } from './entity-action'

const mayRun = (access: Access) => can(access, 'finance.dunning.run')
const mayApprove = (access: Access) => can(access, 'finance.dunning.approve')
const mayBlock = (access: Access) => can(access, 'finance.dunning.block.update')
const maySettings = (access: Access) => can(access, 'finance.dunning.settings.update')

type NoticeRecord = Pick<DunningNotice, 'id' | 'status' | 'noticeNumber'>

/** Actions of the dunning work: the page, the history cards and the settings run these definitions. */
export function createDunningActions(t: TFunction<'finance'>) {
  const createProposal: EntityActionDefinition<object, { createProposal: () => void }> = {
    id: ids.dunningCreateProposal,
    kind: 'run',
    label: t('dunning.proposal.create'),
    icon: ListChecks,
    isAllowed: mayRun,
    isEnabled: () => true,
    run: (_record, context) => context.createProposal(),
  }
  const approve: EntityActionDefinition<{ selected: number }, { approve: () => void }> = {
    id: ids.dunningApprove,
    kind: 'run',
    label: t('dunning.approve.action'),
    icon: Stamp,
    isAllowed: mayApprove,
    isEnabled: (record) => record.selected > 0,
    run: (_record, context) => context.approve(),
  }
  const undoApproval: EntityActionDefinition<object, { undo: () => void }> = {
    id: ids.dunningUndoApproval,
    kind: 'run',
    label: t('dunning.approve.undo'),
    icon: Undo2,
    isAllowed: mayApprove,
    isEnabled: () => true,
    run: (_record, context) => context.undo(),
  }
  const openPdf: EntityActionDefinition<NoticeRecord, { openPdf: (notice: NoticeRecord) => void }> = {
    id: ids.dunningOpenPdf,
    kind: 'run',
    label: t('dunning.notices.openPdf'),
    icon: FileText,
    isAllowed: mayRun,
    isEnabled: () => true,
    run: (record, context) => context.openPdf(record),
  }
  const downloadPdf: EntityActionDefinition<NoticeRecord, { downloadPdf: (notice: NoticeRecord) => void }> = {
    id: ids.dunningDownloadPdf,
    kind: 'run',
    label: t('dunning.notices.downloadPdf'),
    icon: Download,
    isAllowed: mayRun,
    isEnabled: () => true,
    run: (record, context) => context.downloadPdf(record),
  }
  const markSent: EntityActionDefinition<NoticeRecord, { markSent: (notice: NoticeRecord) => void }> = {
    id: ids.dunningMarkSent,
    kind: 'run',
    label: t('dunning.notices.markSent'),
    icon: Send,
    isAllowed: mayApprove,
    isEnabled: (record) => record.status === 'APPROVED',
    run: (record, context) => context.markSent(record),
  }
  const cancelNotice: EntityActionDefinition<NoticeRecord, { cancel: (notice: NoticeRecord, reason: string) => void }> = {
    id: ids.dunningCancelNotice,
    kind: 'run',
    label: t('dunning.notices.cancel'),
    icon: X,
    destructive: true,
    confirm: (record) => ({
      title: t('dunning.notices.cancelTitle', { number: record.noticeNumber }),
      description: t('dunning.notices.cancelDescription'),
      confirmLabel: t('dunning.notices.cancel'),
      reason: { label: t('dunning.notices.cancelReason'), maxLength: 500, required: true },
    }),
    isAllowed: mayApprove,
    isEnabled: (record) => record.status !== 'CANCELLED',
    run: (record, context, input) => context.cancel(record, input?.reason ?? ''),
  }
  const setBlock: EntityActionDefinition<object, { openBlock: () => void }> = {
    id: ids.dunningSetBlock,
    kind: 'run',
    label: t('dunning.block.set'),
    icon: Ban,
    isAllowed: mayBlock,
    isEnabled: () => true,
    run: (_record, context) => context.openBlock(),
  }
  const clearBlock: EntityActionDefinition<object, { clearBlock: () => void }> = {
    id: ids.dunningClearBlock,
    kind: 'run',
    label: t('dunning.block.clear'),
    icon: ShieldOff,
    isAllowed: mayBlock,
    isEnabled: () => true,
    run: (_record, context) => context.clearBlock(),
  }
  const saveSettings: EntityActionDefinition<object, { save: () => void }> = {
    id: ids.dunningSaveSettings,
    kind: 'run',
    label: t('dunning.settings.save'),
    icon: Save,
    isAllowed: maySettings,
    isEnabled: () => true,
    run: (_record, context) => context.save(),
  }
  return { createProposal, approve, undoApproval, openPdf, downloadPdf, markSent, cancelNotice, setBlock, clearBlock, saveSettings }
}

export type NoticeContext = {
  openPdf: (notice: NoticeRecord) => void
  downloadPdf: (notice: NoticeRecord) => void
  markSent: (notice: NoticeRecord) => void
  cancel: (notice: NoticeRecord, reason: string) => void
}
type NoticeListRecord = { notices: readonly (NoticeRecord & { customerName: string })[] }

/**
 * The notice actions of a list for Cmd+K: one entry per action with a child per notice. Each child runs the
 * definition of the row button, with its gate and confirmation.
 */
export function createDunningNoticeListActions(
  t: TFunction<'finance'>,
): EntityActionDefinition<NoticeListRecord, NoticeContext>[] {
  const actions = createDunningActions(t)
  const rows: EntityActionDefinition<NoticeRecord, NoticeContext>[] = [
    actions.openPdf,
    actions.downloadPdf,
    actions.markSent,
    actions.cancelNotice,
  ]
  return rows.map((action) => ({
    id: action.id,
    kind: 'run',
    label: action.label,
    icon: action.icon,
    isAllowed: action.isAllowed,
    isEnabled: (record) => record.notices.some((notice) => action.isEnabled(notice)),
    children: (record) =>
      record.notices
        .filter((notice) => action.isEnabled(notice))
        .map((notice) => ({
          id: `${action.id}.${notice.id}`,
          label: `${notice.noticeNumber} · ${notice.customerName}`,
          destructive: action.destructive,
          confirm: typeof action.confirm === 'function' ? action.confirm(notice) : action.confirm,
          run: (_record, context, input) => action.run(notice, context, input),
        }) as EntityActionChild<NoticeListRecord, NoticeContext>),
    run: () => undefined,
  }))
}
