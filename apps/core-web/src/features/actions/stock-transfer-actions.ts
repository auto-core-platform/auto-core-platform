import type { TFunction } from 'i18next'
import { Ban, Check, PackageCheck, Plus, RotateCcw, Truck, X } from 'lucide-react'

import type { StockTransfer } from '@/api/stock-transfers'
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
    isAllowedForRole: canCreateStockTransfer,
    isEnabled: () => true,
    run: (_record, { openCreate }) => {
      openCreate()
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
}

export type StockTransferDetailActionContext = {
  approve: (transfer: StockTransfer) => void | Promise<void>
  openRejectDialog: () => void
  openCancelDialog: () => void
  ship: (transfer: StockTransfer) => void | Promise<void>
  receive: (transfer: StockTransfer) => void | Promise<void>
  returnUnreceived: (transfer: StockTransfer) => void | Promise<void>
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
      isAllowedForRole: canApproveOrRejectStockTransferRole,
      isEnabled: (record) => record.access.canApprove && !record.approvePending,
      whenUnavailable: (record) => (record.access.canApprove ? 'disable' : 'hide'),
      run: (record, context) => context.approve(record),
    },
    {
      id: ENTITY_ACTION_IDS.stockTransferReject,
      kind: 'dialog',
      label: t('inventory:actions.reject'),
      icon: X,
      isAllowedForRole: canApproveOrRejectStockTransferRole,
      isEnabled: (record) => record.access.canApprove,
      run: (_record, context) => {
        context.openRejectDialog()
      },
    },
    {
      id: ENTITY_ACTION_IDS.stockTransferCancel,
      kind: 'dialog',
      label: t('common:actions.cancel'),
      icon: Ban,
      isAllowedForRole: (role) => role !== '',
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
      isAllowedForRole: (role) => role !== '',
      isEnabled: (record) => record.access.canShip && record.shipReady && !record.shipPending,
      whenUnavailable: (record) => (record.access.canShip ? 'disable' : 'hide'),
      run: (record, context) => context.ship(record),
    },
    {
      id: ENTITY_ACTION_IDS.stockTransferReceive,
      kind: 'run',
      label: t('inventory:actions.receiveStock'),
      icon: PackageCheck,
      isAllowedForRole: (role) => role !== '',
      isEnabled: (record) => record.access.canReceive && !record.receivePending,
      whenUnavailable: (record) => (record.access.canReceive ? 'disable' : 'hide'),
      run: (record, context) => context.receive(record),
    },
    {
      id: ENTITY_ACTION_IDS.stockTransferReturn,
      kind: 'run',
      label: t('inventory:actions.returnUnreceived'),
      icon: RotateCcw,
      isAllowedForRole: (role) => role !== '',
      isEnabled: (record) => record.access.canReturn && !record.returnPending,
      whenUnavailable: (record) => (record.access.canReturn ? 'disable' : 'hide'),
      run: (record, context) => context.returnUnreceived(record),
    },
  ]
}
