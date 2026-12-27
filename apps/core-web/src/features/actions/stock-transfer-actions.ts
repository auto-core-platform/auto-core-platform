import type { TFunction } from 'i18next'
import { Ban, Check, PackageCheck, PackageX, Pencil, Plus, Printer, RotateCcw, Truck, Undo2, X, ArrowRightLeft } from 'lucide-react'

import { can } from '@/access/access'
import type { StockTransfer, StockTransferDocumentKind } from '@/api/stock-transfers'
import type { TransferAccess } from '@/pages/stock-transfers/stock-transfer-detail-logic'
import {
  canApproveOrRejectStockTransferRole,
  canCreateStockTransfer,
} from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type StockTransferCreateContext = {
  openCreate: () => void
}

export function createStockTransferCreateAction(
  t: TFunction<'inventory'>,
): EntityActionDefinition<{ id: string }, StockTransferCreateContext> {
  return {
    id: ENTITY_ACTION_IDS.stockTransferCreate,
    kind: 'dialog',
    label: t('stockTransfers.list.newTransfer'),
    icon: Plus,
    isAllowed: canCreateStockTransfer,
    isEnabled: () => true,
    run: (_record, { openCreate }) => {
      openCreate()
    },
  }
}

export type StockTransferSwitchSiteRecord = { id: string; siteId: string; siteName: string | null }

export type StockTransferSwitchSiteContext = {
  switchSite: (siteId: string) => void
}

/** Button of the site hint on the detail page: switches the active site to the one the transfer step needs. */
export function createStockTransferSwitchSiteAction(
  t: TFunction<'inventory'>,
  siteName: string | null,
): EntityActionDefinition<StockTransferSwitchSiteRecord, StockTransferSwitchSiteContext> {
  return {
    id: ENTITY_ACTION_IDS.stockTransferSwitchSite,
    kind: 'run',
    label: siteName
      ? t('stockTransfers.detail.switchSiteAction', { site: siteName })
      : t('stockTransfers.detail.switchSiteActionFallback'),
    icon: ArrowRightLeft,
    isAllowed: (access) => can(access, 'stock.transfer.ship') || can(access, 'stock.transfer.receive'),
    isEnabled: () => true,
    run: (record, { switchSite }) => {
      switchSite(record.siteId)
    },
  }
}

export type StockTransferDetailActionRecord = StockTransfer & {
  access: TransferAccess
  shipReady: boolean
  shipPending: boolean
  approvePending: boolean
  receivePending: boolean
  returnPending: boolean
  acceptReturnPending: boolean
}

export type StockTransferDetailActionContext = {
  approve: (transfer: StockTransfer) => void | Promise<void>
  openRejectDialog: () => void
  openCancelDialog: () => void
  ship: (transfer: StockTransfer) => void | Promise<void>
  receive: (transfer: StockTransfer) => void | Promise<void>
  returnUnreceived: (transfer: StockTransfer) => void | Promise<void>
  openAcceptReturnDialog: () => void
  openEditDialog: () => void
}

export type StockTransferDetailActionDefinition = EntityActionDefinition<
  StockTransferDetailActionRecord,
  StockTransferDetailActionContext
>

export function createStockTransferDetailActions(
  t: TFunction<['inventory', 'common']>,
): StockTransferDetailActionDefinition[] {
  return [
    {
      id: ENTITY_ACTION_IDS.stockTransferApprove,
      kind: 'run',
      label: t('inventory:actions.approve'),
      icon: Check,
      isAllowed: canApproveOrRejectStockTransferRole,
      isEnabled: (record) => record.access.canApprove && !record.approvePending,
      whenUnavailable: (record) => (record.access.canApprove ? 'disable' : 'hide'),
      run: (record, context) => context.approve(record),
    },
    {
      id: ENTITY_ACTION_IDS.stockTransferReject,
      kind: 'dialog',
      label: t('inventory:actions.reject'),
      icon: X,
      isAllowed: (access) => can(access, 'stock.transfer.reject'),
      isEnabled: (record) => record.access.canApprove,
      run: (_record, context) => {
        context.openRejectDialog()
      },
    },
    {
      id: ENTITY_ACTION_IDS.stockTransferCancel,
      kind: 'dialog',
      label: t('inventory:actions.cancelTransferTrigger'),
      icon: Ban,
      isAllowed: (access) => can(access, 'stock.transfer.cancel'),
      isEnabled: (record) => record.access.canCancel,
      run: (_record, context) => {
        context.openCancelDialog()
      },
    },
    {
      id: ENTITY_ACTION_IDS.stockTransferShip,
      kind: 'run',
      label: t('inventory:actions.ship'),
      icon: Truck,
      isAllowed: (access) => can(access, 'stock.transfer.ship'),
      isEnabled: (record) => record.access.canShip && record.shipReady && !record.shipPending,
      whenUnavailable: (record) => (record.access.canShip ? 'disable' : 'hide'),
      run: (record, context) => context.ship(record),
    },
    {
      id: ENTITY_ACTION_IDS.stockTransferReceive,
      kind: 'run',
      label: t('inventory:actions.receiveStock'),
      icon: PackageCheck,
      isAllowed: (access) => can(access, 'stock.transfer.receive'),
      isEnabled: (record) => record.access.canReceive && !record.receivePending,
      whenUnavailable: (record) => (record.access.canReceive ? 'disable' : 'hide'),
      run: (record, context) => context.receive(record),
    },
    {
      id: ENTITY_ACTION_IDS.stockTransferReturn,
      kind: 'run',
      label: t('inventory:actions.returnUnreceived'),
      icon: RotateCcw,
      isAllowed: (access) => can(access, 'stock.transfer.return'),
      isEnabled: (record) => record.access.canReturn && !record.returnPending,
      whenUnavailable: (record) => (record.access.canReturn ? 'disable' : 'hide'),
      run: (record, context) => context.returnUnreceived(record),
    },
    {
      id: ENTITY_ACTION_IDS.stockTransferAcceptReturn,
      kind: 'dialog',
      label: t('inventory:actions.acceptReturn'),
      icon: PackageCheck,
      isAllowed: (access) => can(access, 'stock.transfer.receive'),
      isEnabled: (record) => record.access.canAcceptReturn && !record.acceptReturnPending,
      whenUnavailable: (record) => (record.access.canAcceptReturn ? 'disable' : 'hide'),
      run: (_record, context) => {
        context.openAcceptReturnDialog()
      },
    },
    {
      id: ENTITY_ACTION_IDS.stockTransferEdit,
      kind: 'dialog',
      label: t('inventory:actions.editTransfer'),
      icon: Pencil,
      isAllowed: canCreateStockTransfer,
      isEnabled: (record) => record.access.canEdit,
      whenUnavailable: () => 'hide',
      run: (_record, context) => {
        context.openEditDialog()
      },
    },
  ]
}

export type StockTransferClarificationActionRecord = StockTransfer & {
  access: TransferAccess
  resolvePending: boolean
}

export type StockTransferClarificationActionContext = {
  openFoundDialog: () => void
  openWriteOffDialog: () => void
}

/** "Not arrived" clarification (AUT-3542): found goods go back to the shelf, lost goods are written off. */
export function createStockTransferClarificationActions(
  t: TFunction<['inventory', 'common']>,
): EntityActionDefinition<StockTransferClarificationActionRecord, StockTransferClarificationActionContext>[] {
  return [
    {
      id: ENTITY_ACTION_IDS.stockTransferFound,
      kind: 'dialog',
      label: t('inventory:actions.foundMissing'),
      icon: Undo2,
      isAllowed: (access) => can(access, 'stock.transfer.return'),
      isEnabled: (record) => record.access.canResolveClarification && !record.resolvePending,
      run: (_record, context) => {
        context.openFoundDialog()
      },
    },
    {
      id: ENTITY_ACTION_IDS.stockTransferWriteOff,
      kind: 'dialog',
      label: t('inventory:actions.writeOffLoss'),
      icon: PackageX,
      // Writing off follows the rule for stock corrections.
      isAllowed: (access) => can(access, 'stock.adjust'),
      isEnabled: (record) => record.access.canResolveClarification && !record.resolvePending,
      run: (_record, context) => {
        context.openWriteOffDialog()
      },
    },
  ]
}

export type StockTransferDocumentActionRecord = StockTransfer & {
  access: TransferAccess
  printPending: boolean
}

export type StockTransferDocumentActionContext = {
  printDocument: (transfer: StockTransfer, kind: StockTransferDocumentKind) => void | Promise<void>
}

export type StockTransferDocumentActionDefinition = EntityActionDefinition<
  StockTransferDocumentActionRecord,
  StockTransferDocumentActionContext
>

/** Packing slip and delivery note (AUT-1684): own definitions so the header action list stays small. */
export function createStockTransferDocumentActions(
  t: TFunction<['inventory', 'common']>,
): StockTransferDocumentActionDefinition[] {
  return [
    {
      id: ENTITY_ACTION_IDS.stockTransferPrintPackingSlip,
      kind: 'run',
      label: t('inventory:actions.printPackingSlip'),
      icon: Printer,
      isAllowed: (access) => can(access, 'stock.transfer.read'),
      isEnabled: (record) => record.access.canPrintPackingSlip && !record.printPending,
      whenUnavailable: () => 'hide',
      run: (record, context) => context.printDocument(record, 'packing-slip'),
    },
    {
      id: ENTITY_ACTION_IDS.stockTransferPrintDeliveryNote,
      kind: 'run',
      label: t('inventory:actions.printDeliveryNote'),
      icon: Printer,
      isAllowed: (access) => can(access, 'stock.transfer.read'),
      isEnabled: (record) => record.access.canPrintDeliveryNote && !record.printPending,
      whenUnavailable: () => 'hide',
      run: (record, context) => context.printDocument(record, 'delivery-note'),
    },
  ]
}
