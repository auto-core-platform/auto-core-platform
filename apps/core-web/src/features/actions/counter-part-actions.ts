import type { TFunction } from 'i18next'
import { Ban, Mail, PackagePlus, Printer, Undo2, Warehouse, type LucideIcon } from 'lucide-react'

import { can, type Access } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import type { PageControlRecord, RunContext } from './page-control-actions'

type CounterAction = EntityActionDefinition<PageControlRecord, RunContext>

function counterAction(
  id: string,
  label: string,
  icon: LucideIcon,
  isAllowed: (access: Access) => boolean,
  kind: 'run' | 'dialog' = 'run',
): CounterAction {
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

const mayPurchase = (access: Access) => can(access, 'parts.requisition.purchase')

/** AUT-4512: opens the supplier order dialog for customer lines. */
export const createCounterPartOrderAction = (t: TFunction<'sales'>): CounterAction =>
  counterAction(ENTITY_ACTION_IDS.counterPartOrder, t('counterParts.order'), PackagePlus, mayPurchase, 'dialog')

/** The same step for an order that is still a draft: it is confirmed first. */
export const createCounterPartConfirmAndOrderAction = (t: TFunction<'sales'>): CounterAction => ({
  ...createCounterPartOrderAction(t),
  label: t('counterParts.confirmAndOrder'),
})

export const createCounterPartPickupEmailAction = (t: TFunction<'sales'>): CounterAction =>
  counterAction(ENTITY_ACTION_IDS.counterPartPickupEmail, t('counterParts.sendEmail'), Mail, (access) =>
    can(access, 'sales.order.update'),
  )

export const createCounterPartCancelSupplierOrderAction = (t: TFunction<'sales'>): CounterAction =>
  counterAction(ENTITY_ACTION_IDS.counterPartCancelSupplierOrder, t('counterParts.cancelSupplierOrder'), Ban, mayPurchase)

export const createCounterPartKeepStockAction = (t: TFunction<'sales'>): CounterAction =>
  counterAction(ENTITY_ACTION_IDS.counterPartKeepStock, t('counterParts.keepStock'), Warehouse, mayPurchase)

export const createCounterPartReturnAction = (t: TFunction<'sales'>): CounterAction =>
  counterAction(ENTITY_ACTION_IDS.counterPartReturnToVendor, t('counterParts.returnToVendor'), Undo2, mayPurchase)

export const createCounterPartPrintLabelsAction = (t: TFunction<'sales'>): CounterAction =>
  counterAction(ENTITY_ACTION_IDS.counterPartPrintLabels, t('counterParts.printLabels'), Printer, (access) =>
    can(access, 'sales.order.read'),
  )
