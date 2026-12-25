import { ClipboardCopy, Download, Plus, Pencil, Trash2, Upload } from 'lucide-react'
import type { TFunction } from 'i18next'

import { canSendPurchaseOrder } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type OrderFileAction = EntityActionDefinition<unknown, unknown>

export type OrderFileActionHandlers = {
  download: () => void
  confirm: () => void
  copy: () => void
}

type FileState = {
  settingId: string
  method: 'EMAIL' | 'FILE' | 'PORTAL'
  canDownload: boolean
  canConfirm: boolean
}

const confirmLabelKeys = {
  FILE: 'orderFiles.confirm.FILE',
  PORTAL: 'orderFiles.confirm.PORTAL',
  EMAIL: 'orderFiles.confirm.EMAIL',
} as const

/** Actions of one order file (AUT-4579). The card renders them as buttons and hands the same list to Cmd+K. */
export function createOrderFileActions(
  t: TFunction<'finance'>,
  name: string,
  file: FileState,
  handlers: OrderFileActionHandlers,
): { download: OrderFileAction; confirm: OrderFileAction; copy: OrderFileAction } {
  const suffix = file.settingId.replaceAll('-', '')
  const base = { isAllowed: canSendPurchaseOrder, searchKeywords: name }
  return {
    download: {
      ...base,
      id: `${ENTITY_ACTION_IDS.purchaseOrderOrderFileDownload}.${suffix}`,
      label: t('orderFiles.download'),
      paletteLabel: t('orderFiles.downloadFor', { name }),
      icon: Download,
      isEnabled: () => file.method === 'FILE' && file.canDownload,
      run: handlers.download,
    },
    confirm: {
      ...base,
      id: `${ENTITY_ACTION_IDS.purchaseOrderOrderFileConfirm}.${suffix}`,
      label: t(confirmLabelKeys[file.method]),
      paletteLabel: `${t(confirmLabelKeys[file.method])} ${name}`,
      icon: Upload,
      isEnabled: () => file.canConfirm,
      whenUnavailable: 'disable',
      run: handlers.confirm,
    },
    copy: {
      ...base,
      id: `${ENTITY_ACTION_IDS.purchaseOrderOrderFileCopy}.${suffix}`,
      label: t('orderFiles.copy'),
      paletteLabel: t('orderFiles.copyFor', { name }),
      icon: ClipboardCopy,
      isEnabled: () => file.method !== 'EMAIL',
      run: handlers.copy,
    },
  }
}

/** The open purchase-order page owns its file actions; Cmd+K reads them from here. */
let pageActions: { orderId: string; actions: OrderFileAction[] } | null = null

export function setOrderFilePaletteActions(next: { orderId: string; actions: OrderFileAction[] } | null): void {
  pageActions = next
}

export function orderFilePaletteActions(orderId: string): OrderFileAction[] {
  return pageActions?.orderId === orderId ? pageActions.actions : []
}

/** Static list of the order setup actions, for the registry fixtures. */
export function createOrderSetupActions(t: TFunction<'finance'>): OrderFileAction[] {
  const define = (id: string, label: string, icon: OrderFileAction['icon']): OrderFileAction => ({
    id,
    label,
    icon,
    isAllowed: canSendPurchaseOrder,
    isEnabled: () => true,
    run: () => {},
  })
  return [
    define(ENTITY_ACTION_IDS.purchaseOrderOrderFileDownload, t('orderFiles.download'), Download),
    define(ENTITY_ACTION_IDS.purchaseOrderOrderFileConfirm, t('orderFiles.confirm.FILE'), Upload),
    define(ENTITY_ACTION_IDS.purchaseOrderOrderFileCopy, t('orderFiles.copy'), ClipboardCopy),
    define(ENTITY_ACTION_IDS.vendorOrderSettingAdd, t('orderSetup.addSetting'), Plus),
    define(ENTITY_ACTION_IDS.vendorOrderSettingEdit, t('orderSetup.editSetting'), Pencil),
    define(ENTITY_ACTION_IDS.vendorOrderSettingRemove, t('orderSetup.removeSetting'), Trash2),
    define(ENTITY_ACTION_IDS.vendorOrderFormatAdd, t('orderSetup.addFormat'), Plus),
    define(ENTITY_ACTION_IDS.vendorOrderFormatEdit, t('orderSetup.editFormat'), Pencil),
    define(ENTITY_ACTION_IDS.vendorOrderFormatRemove, t('orderSetup.removeFormat'), Trash2),
  ]
}
