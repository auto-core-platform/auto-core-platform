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

type Navigate = { navigate: (to: string) => void }

/** Adding works from every tab of the supplier page: the tab opens its dialog from the address. */
export function createVendorOrderSetupActions(t: TFunction<'finance'>) {
  const add = (
    id: string,
    label: string,
    target: 'setting' | 'format',
  ): EntityActionDefinition<{ id: string }, Navigate> => ({
    id,
    kind: 'navigate',
    label,
    icon: Plus,
    isAllowed: canSendPurchaseOrder,
    isEnabled: () => true,
    run: (vendor, { navigate }) => navigate(`/vendors/${vendor.id}?tab=ordering&add=${target}`),
  })
  return {
    addSetting: add(ENTITY_ACTION_IDS.vendorOrderSettingAdd, t('orderSetup.addSetting'), 'setting'),
    addFormat: add(ENTITY_ACTION_IDS.vendorOrderFormatAdd, t('orderSetup.addFormat'), 'format'),
  }
}

type Named = { id: string; name: string }

export type OrderSetupHandlers = {
  editSetting: (id: string) => void
  removeSetting: (id: string) => void
  editFormat: (id: string) => void
  removeFormat: (id: string) => void
}

/** Edit and delete, one child entry per setting or format of the open tab. */
export function createOrderSetupRowActions(
  t: TFunction<'finance'>,
  rows: { settings: Named[]; formats: Named[] },
  handlers: OrderSetupHandlers,
): OrderFileAction[] {
  const group = (
    id: string,
    label: string,
    icon: OrderFileAction['icon'],
    entries: Named[],
    run: (entryId: string) => void,
  ): OrderFileAction => ({
    id,
    label,
    icon,
    isAllowed: canSendPurchaseOrder,
    isEnabled: () => entries.length > 0,
    children: entries.map((entry) => ({
      id: `${id}.${entry.id.replaceAll('-', '')}`,
      label: entry.name,
      run: () => run(entry.id),
    })),
    run: () => {},
  })
  return [
    group(ENTITY_ACTION_IDS.vendorOrderSettingEdit, t('orderSetup.editSetting'), Pencil, rows.settings, handlers.editSetting),
    group(ENTITY_ACTION_IDS.vendorOrderSettingRemove, t('orderSetup.removeSetting'), Trash2, rows.settings, handlers.removeSetting),
    group(ENTITY_ACTION_IDS.vendorOrderFormatEdit, t('orderSetup.editFormat'), Pencil, rows.formats, handlers.editFormat),
    group(ENTITY_ACTION_IDS.vendorOrderFormatRemove, t('orderSetup.removeFormat'), Trash2, rows.formats, handlers.removeFormat),
  ]
}

let tabActions: { vendorId: string; actions: OrderFileAction[] } | null = null

export function setOrderSetupPaletteActions(next: { vendorId: string; actions: OrderFileAction[] } | null): void {
  tabActions = next
}

export function orderSetupPaletteActions(vendorId: string): OrderFileAction[] {
  return tabActions?.vendorId === vendorId ? tabActions.actions : []
}

/** Static list of the order file and setup actions, for the registry fixtures. */
export function createOrderSetupActions(t: TFunction<'finance'>): OrderFileAction[] {
  const file = createOrderFileActions(
    t,
    '',
    { settingId: '', method: 'FILE', canDownload: true, canConfirm: true },
    { download: () => {}, confirm: () => {}, copy: () => {} },
  )
  const added = createVendorOrderSetupActions(t)
  const nothing = () => {}
  return [
    { ...file.download, id: ENTITY_ACTION_IDS.purchaseOrderOrderFileDownload },
    { ...file.confirm, id: ENTITY_ACTION_IDS.purchaseOrderOrderFileConfirm },
    { ...file.copy, id: ENTITY_ACTION_IDS.purchaseOrderOrderFileCopy },
    added.addSetting as OrderFileAction,
    added.addFormat as OrderFileAction,
    ...createOrderSetupRowActions(
      t,
      { settings: [], formats: [] },
      { editSetting: nothing, removeSetting: nothing, editFormat: nothing, removeFormat: nothing },
    ),
  ]
}
