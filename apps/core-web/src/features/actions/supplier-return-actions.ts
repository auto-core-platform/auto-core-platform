import type { TFunction } from 'i18next'
import { can, type Access } from '@/access/access'
import type { SupplierReturn, SupplierReturnLine } from '@/api/supplier-returns'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

const mayBook = (access: Access) => can(access, 'purchase.order.receive')

export type ReturnDialog = 'approve' | 'send' | 'credit'
export type ReturnRunContext = {
  open: (dialog: ReturnDialog) => void
  cancel: () => void
  download: (kind: 'pdf' | 'file') => void
}

/** AUT-3298: the actions on one supplier return: page buttons and Cmd+K. */
export function createSupplierReturnActions(t: TFunction<'finance'>) {
  const define = (
    id: string,
    label: string,
    isEnabled: (row: SupplierReturn) => boolean,
    run: (context: ReturnRunContext) => void,
    extra: { kind?: 'run'; isAllowed?: (access: Access) => boolean } = {},
  ): EntityActionDefinition<SupplierReturn, ReturnRunContext> => ({
    id,
    kind: 'dialog',
    label,
    isAllowed: mayBook,
    isEnabled,
    run: (_row, context) => run(context),
    ...extra,
  })
  const read = { kind: 'run' as const, isAllowed: (access: Access) => can(access, 'purchase.order.read') }
  return {
    send: define(ENTITY_ACTION_IDS.supplierReturnSend, t('supplierReturns.detail.send'),
      (row) => row.status === 'OPEN', (context) => context.open('send')),
    approve: define(ENTITY_ACTION_IDS.supplierReturnApprove, t('supplierReturns.detail.approve'),
      (row) => row.status === 'OPEN', (context) => context.open('approve')),
    credit: define(ENTITY_ACTION_IDS.supplierReturnCredit, t('supplierReturns.detail.credit'),
      (row) => row.status === 'SENT' && row.lines.some((line) => line.openShippedQuantity > 0), (context) => context.open('credit')),
    pdf: define(ENTITY_ACTION_IDS.supplierReturnPdf, t('supplierReturns.detail.pdf'),
      () => true, (context) => context.download('pdf'), read),
    file: define(ENTITY_ACTION_IDS.supplierReturnOrderFile, t('supplierReturns.send.downloadFile'),
      () => true, (context) => context.download('file'), read),
    cancel: {
      id: ENTITY_ACTION_IDS.supplierReturnCancel,
      kind: 'run',
      label: t('supplierReturns.detail.cancel'),
      isAllowed: mayBook,
      isEnabled: (row) => row.status === 'OPEN' && row.lines.every((line) => line.shippedQuantity + line.restockedQuantity + line.scrappedQuantity === 0),
      destructive: true,
      confirm: {
        title: t('supplierReturns.detail.cancel'),
        description: t('supplierReturns.detail.cancelConfirm'),
        confirmLabel: t('supplierReturns.detail.cancel'),
      },
      run: (_row, context) => context.cancel(),
    } as EntityActionDefinition<SupplierReturn, ReturnRunContext>,
  }
}

export type ReturnLineRecord = { line: SupplierReturnLine; status: SupplierReturn['status'] }
export type ReturnLineRunContext = { resolve: () => void; close: () => void }

export function createSupplierReturnLineActions(t: TFunction<'finance'>) {
  const resolve: EntityActionDefinition<ReturnLineRecord, ReturnLineRunContext> = {
    id: ENTITY_ACTION_IDS.supplierReturnResolve,
    kind: 'dialog',
    label: t('supplierReturns.detail.resolve'),
    isAllowed: mayBook,
    isEnabled: ({ line, status }) =>
      (status === 'OPEN' || status === 'SENT') && line.heldQuantity + line.openShippedQuantity > 0,
    run: (_row, context) => context.resolve(),
  }
  const close: EntityActionDefinition<ReturnLineRecord, ReturnLineRunContext> = {
    id: ENTITY_ACTION_IDS.supplierReturnCloseLine,
    kind: 'dialog',
    label: t('supplierReturns.detail.closeLine'),
    isAllowed: mayBook,
    // Closing settles the shipped units; what is still here is taken back or scrapped.
    isEnabled: ({ line, status }) => status === 'SENT' && line.openShippedQuantity > 0,
    run: (_row, context) => context.close(),
  }
  return { resolve, close }
}

export type NewReturnRunContext = { open: () => void }

export function createSupplierReturnListActions(t: TFunction<'finance'>) {
  const create: EntityActionDefinition<object, NewReturnRunContext> = {
    id: ENTITY_ACTION_IDS.supplierReturnCreate,
    kind: 'dialog',
    label: t('supplierReturns.list.create'),
    isAllowed: mayBook,
    isEnabled: () => true,
    run: (_row, context) => context.open(),
  }
  return { create }
}

export type ReturnRuleRunContext = { add: () => void; edit: () => void; remove: () => void }

export function createReturnRuleActions(t: TFunction<'finance'>) {
  const define = (id: string, label: string, run: (context: ReturnRuleRunContext) => void): EntityActionDefinition<object, ReturnRuleRunContext> => ({
    id,
    kind: 'dialog',
    label,
    isAllowed: mayBook,
    isEnabled: () => true,
    run: (_row, context) => run(context),
  })
  return {
    add: define(ENTITY_ACTION_IDS.vendorReturnRuleAdd, t('supplierReturns.rules.add'), (context) => context.add()),
    edit: define(ENTITY_ACTION_IDS.vendorReturnRuleEdit, t('supplierReturns.rules.edit'), (context) => context.edit()),
    remove: define(ENTITY_ACTION_IDS.vendorReturnRuleRemove, t('supplierReturns.rules.remove'), (context) => context.remove()),
  }
}
