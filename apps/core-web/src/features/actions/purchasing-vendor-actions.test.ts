// @vitest-environment node
import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { canManagePurchaseOrders } from './action-role-predicates'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import { filterEntityActions, isRegisteredEntityActionId } from './entity-action'
import {
  createPurchaseOrderDetailActions,
  createPurchaseOrderListActions,
  createVendorDetailActions,
  createVendorListActions,
  openPurchaseOrderDialogParam,
  type PurchaseOrderDetailActionRecord,
} from './purchasing-vendor-actions'

const passthroughT = (key: string) => key

function poRecord(overrides: Partial<PurchaseOrderDetailActionRecord> = {}): PurchaseOrderDetailActionRecord {
  return {
    id: 'po-1',
    vendor_id: 'vendor-1',
    order_number: 'PO-2026-0001',
    status: 'DRAFT',
    createdAt: '2026-08-18T00:00:00.000Z',
    items: [
      {
        id: 'item-1',
        catalog_item_id: 'cat-1',
        quantity: 2,
        quantity_received: 0,
        quantity_over_accepted: 0,
        quantity_rejected: 0,
        unit_cost: '10',
      },
    ],
    unbilledCount: 0,
    ...overrides,
  }
}

describe('purchasing permission predicates', () => {
  it.each(['OWNER', 'ADMIN', 'SALES', 'ACCOUNTING', 'DEMO'] as const)(
    'allows role %s for purchase orders',
    (role) => {
      expect(canManagePurchaseOrders(accessForRole(role))).toBe(true)
    },
  )

  // Unchanged from before AUT-866: every signed-in role except the mechanic profile.
  it.each(['TECH', null] as const)('denies role %j for purchase orders', (role) => {
    expect(canManagePurchaseOrders(accessForRole(role))).toBe(false)
  })
})

describe('vendor actions per role (AUT-1827)', () => {
  const list = createVendorListActions(passthroughT as TFunction<'finance'>)
  const detail = createVendorDetailActions(passthroughT as TFunction<'finance'>)
  const vendor = { id: 'vendor-1', name: 'Nordteile' }
  const detailActions = [detail.importPriceList, detail.newPurchaseOrder, detail.newPurchaseBill]

  it('offers ACCOUNTING vendor create and a new bill, but no delete or purchase order (AUT-3257)', () => {
    const access = accessForRole('ACCOUNTING')
    expect(filterEntityActions([list.create], access, {}).map((a) => a.id)).toEqual(['vendor.create'])
    expect(filterEntityActions([list.remove], access, vendor)).toEqual([])
    expect(filterEntityActions(detailActions, access, vendor)).toEqual([detail.newPurchaseBill])
  })

  it.each(['DEMO', 'TECH'] as const)('offers %s no vendor create, delete or detail action', (role) => {
    expect(filterEntityActions([list.create], accessForRole(role), {})).toEqual([])
    expect(filterEntityActions([list.remove], accessForRole(role), vendor)).toEqual([])
    expect(filterEntityActions(detailActions, accessForRole(role), vendor)).toEqual([])
  })

  it('keeps every vendor action for a role holding the permissions', () => {
    expect(filterEntityActions([list.create], accessForRole('SALES'), {}).map((a) => a.id)).toEqual(['vendor.create'])
    expect(filterEntityActions([list.remove], accessForRole('SALES'), vendor).map((a) => a.id)).toEqual(['vendor.delete'])
    // The price list import follows the admin-only data import (AUT-1844).
    expect(filterEntityActions(detailActions, accessForRole('SALES'), vendor).map((a) => a.id)).not.toContain('vendor.importPriceList')
    expect(filterEntityActions(detailActions, accessForRole('ADMIN'), vendor)).toHaveLength(3)
  })
})

describe('vendor delete action (AUT-1836)', () => {
  const remove = createVendorListActions(passthroughT as TFunction<'finance'>).remove

  it.each([
    [0, true],
    [3, false],
  ])('with %i linked records, delete offered: %s', (count, offered) => {
    const vendor = { id: 'v-1', name: 'Hella', linked_records_count: count }
    expect(filterEntityActions([remove], accessForRole('OWNER'), vendor)).toEqual(offered ? [remove] : [])
  })
})

describe('purchase order actions per role (AUT-1554)', () => {
  const detail = createPurchaseOrderDetailActions(passthroughT as TFunction<'finance'>)
  const list = createPurchaseOrderListActions(passthroughT as TFunction<'finance'>)
  const po = poRecord({ status: 'DRAFT', unbilledCount: 1 })
  const detailActions = [detail.markAsSent, detail.createBill, detail.receive, detail.quickAdd, detail.edit, detail.deleteItem, detail.remove]

  // ACCOUNTING holds purchase.invoice.create (AUT-3257) but no purchase.order.read, so it never opens an order.
  it('offers ACCOUNTING only the bill from a purchase order', () => {
    const access = accessForRole('ACCOUNTING')
    expect(filterEntityActions([list.create], access, {})).toEqual([])
    expect(filterEntityActions([list.remove], access, po)).toEqual([])
    expect(filterEntityActions(detailActions, access, po)).toEqual([detail.createBill])
  })

  it.each(['DEMO', 'TECH'] as const)('offers %s no purchase order action', (role) => {
    expect(filterEntityActions([list.create], accessForRole(role), {})).toEqual([])
    expect(filterEntityActions([list.remove], accessForRole(role), po)).toEqual([])
    expect(filterEntityActions(detailActions, accessForRole(role), po)).toEqual([])
  })

  it.each(['ACCOUNTING', 'DEMO'] as const)('offers %s no vendor.newPurchaseOrder action', (role) => {
    const vendorDetail = createVendorDetailActions(passthroughT as TFunction<'finance'>)
    expect(filterEntityActions([vendorDetail.newPurchaseOrder], accessForRole(role), { id: 'vendor-1', name: 'Nordteile' })).toEqual([])
  })

  it('AUT-3292: offers goods receipt on a completed order, for a surplus delivery', () => {
    const completed = poRecord({ status: 'COMPLETED', unbilledCount: 0 })
    expect(filterEntityActions([detail.receive], accessForRole('SALES'), completed).map((a) => a.id)).toEqual(['purchaseOrder.receive'])
  })

  it('keeps the actions for a role holding the permissions', () => {
    expect(filterEntityActions([list.create], accessForRole('SALES'), {}).map((a) => a.id)).toEqual(['purchaseOrder.create'])
    expect(filterEntityActions(detailActions, accessForRole('SALES'), po).map((a) => a.id)).toEqual([
      'purchaseOrder.markAsSent',
      'purchaseOrder.createBill',
      'purchaseOrder.receive',
      'purchaseOrder.quickAdd',
      'purchaseOrder.deleteItem',
      'purchaseOrder.delete',
    ])
  })
})

describe('purchase order cancel action (AUT-2575)', () => {
  const cancelIds = (status: 'DRAFT' | 'SENT' | 'PARTIAL' | 'COMPLETED' | 'CANCELLED', role: 'ADMIN' | 'TECH' | 'DEMO' = 'ADMIN') =>
    filterEntityActions(
      [createPurchaseOrderDetailActions(passthroughT as TFunction<'finance'>, 0, status).cancel],
      accessForRole(role),
      poRecord({ status, unbilledCount: 0 }),
    ).map((a) => a.id)

  it('offers cancel only on sent or partly delivered orders, never on drafts, completed or cancelled ones', () => {
    expect(isRegisteredEntityActionId('purchaseOrder.cancel')).toBe(true)
    expect(cancelIds('SENT')).toEqual(['purchaseOrder.cancel'])
    expect(cancelIds('PARTIAL')).toEqual(['purchaseOrder.cancel'])
    for (const status of ['DRAFT', 'COMPLETED', 'CANCELLED'] as const) expect(cancelIds(status)).toEqual([])
  })

  it('WHEN a draft was already sent (sent_at set) THEN cancel is offered and delete is not', () => {
    const actions = createPurchaseOrderDetailActions(passthroughT as TFunction<'finance'>, 0, 'DRAFT')
    const legacy = poRecord({ status: 'DRAFT', sent_at: '2026-12-01T10:00:00.000Z' })
    const admin = accessForRole('ADMIN')
    expect(filterEntityActions([actions.cancel], admin, legacy).map((a) => a.id)).toEqual(['purchaseOrder.cancel'])
    expect(filterEntityActions([actions.remove], admin, legacy)).toEqual([])
    expect(filterEntityActions([actions.remove], admin, poRecord({ status: 'DRAFT' }))).toHaveLength(1)
    const listRemove = createPurchaseOrderListActions(passthroughT as TFunction<'finance'>).remove
    expect(filterEntityActions([listRemove], admin, { id: 'po-1', status: 'DRAFT', sent_at: '2026-12-01T10:00:00.000Z' })).toEqual([])
    expect(filterEntityActions([listRemove], admin, { id: 'po-1', status: 'DRAFT', sent_at: null })).toHaveLength(1)
  })

  it('offers cancel to back office roles only', () => {
    expect(cancelIds('SENT', 'TECH')).toEqual([])
    expect(cancelIds('SENT', 'DEMO')).toEqual([])
  })

  it('labels the action "Rest stornieren" once goods arrived', () => {
    const labelOf = (status: 'SENT' | 'PARTIAL') =>
      createPurchaseOrderDetailActions(passthroughT as TFunction<'finance'>, 0, status).cancel.label
    expect(labelOf('SENT')).toBe('actions.cancelOrder')
    expect(labelOf('PARTIAL')).toBe('actions.cancelRest')
  })

  it('does not offer goods receipt on a cancelled order', () => {
    const receive = createPurchaseOrderDetailActions(passthroughT as TFunction<'finance'>).receive
    expect(filterEntityActions([receive], accessForRole('ADMIN'), poRecord({ status: 'CANCELLED', unbilledCount: 0 }))).toEqual([])
  })
})

describe('purchase order lock actions (AUT-1555)', () => {
  const detail = createPurchaseOrderDetailActions(passthroughT as TFunction<'finance'>)
  const ids = (status: 'DRAFT' | 'SENT' | 'PARTIAL' | 'COMPLETED') =>
    filterEntityActions([detail.quickAdd, detail.edit], accessForRole('ADMIN'), poRecord({ status, unbilledCount: 0 })).map((a) => a.id)

  it('offers quick add only on drafts and the edit action only on sent or partial orders', () => {
    expect(ids('DRAFT')).toEqual(['purchaseOrder.quickAdd'])
    expect(ids('SENT')).toEqual(['purchaseOrder.edit'])
    expect(ids('PARTIAL')).toEqual(['purchaseOrder.edit'])
    expect(ids('COMPLETED')).toEqual([])
  })

  it('offers send by e-mail (Cmd+K) only on drafts and only to back office roles (AUT-1568)', () => {
    const sendIds = (status: 'DRAFT' | 'SENT' | 'PARTIAL' | 'COMPLETED', role: 'ADMIN' | 'TECH' = 'ADMIN') =>
      filterEntityActions([detail.send], accessForRole(role), poRecord({ status, unbilledCount: 0 })).map((a) => a.id)
    expect(isRegisteredEntityActionId('purchaseOrder.send')).toBe(true)
    expect(sendIds('DRAFT')).toEqual(['purchaseOrder.send'])
    expect(sendIds('SENT')).toEqual([])
    expect(sendIds('COMPLETED')).toEqual([])
    expect(sendIds('DRAFT', 'TECH')).toEqual([])
  })

  it('does not enable send by e-mail for a draft without items (AUT-1568)', () => {
    const empty = poRecord({ status: 'DRAFT', items: [] })
    expect(detail.send.isEnabled(empty)).toBe(false)
    const mode = typeof detail.send.whenUnavailable === 'function' ? detail.send.whenUnavailable(empty) : detail.send.whenUnavailable
    expect(mode).toBe('disable')
    expect(detail.send.isEnabled(poRecord())).toBe(true)
    expect(filterEntityActions([detail.send], accessForRole('ADMIN'), empty)).toEqual([])
  })

  it('offers delete item via Cmd+K only on drafts', () => {
    const deleteIds = (status: 'DRAFT' | 'SENT' | 'PARTIAL' | 'COMPLETED') =>
      filterEntityActions([detail.deleteItem], accessForRole('ADMIN'), poRecord({ status, unbilledCount: 0 })).map((a) => a.id)
    expect(deleteIds('DRAFT')).toEqual(['purchaseOrder.deleteItem'])
    expect(deleteIds('SENT')).toEqual([])
    expect(deleteIds('PARTIAL')).toEqual([])
    expect(deleteIds('COMPLETED')).toEqual([])
  })
})

describe('purchase order registry actions (Scenarios 1 & 3)', () => {
  it('registers all action IDs and exposes header/line actions with the same enabled state as the page', () => {
    const detail = createPurchaseOrderDetailActions(passthroughT as TFunction<'finance'>)
    const list = createPurchaseOrderListActions(passthroughT as TFunction<'finance'>)
    const all = [
      list.create,
      list.remove,
      detail.markAsSent,
      detail.createBill,
      detail.receive,
      detail.quickAdd,
      detail.deleteItem,
      detail.remove,
    ]
    for (const action of all) {
      expect(isRegisteredEntityActionId(action.id)).toBe(true)
    }

    const draftNoUnbilled = poRecord({ status: 'DRAFT', unbilledCount: 0 })
    expect(filterEntityActions([detail.markAsSent, detail.createBill, detail.receive, detail.quickAdd, detail.remove], accessForRole('ADMIN'), draftNoUnbilled).map((a) => a.id)).toEqual([
      'purchaseOrder.markAsSent',
      'purchaseOrder.receive',
      'purchaseOrder.quickAdd',
      'purchaseOrder.delete',
    ])
    const palette = mapRegistryActionsToPalette(
      [detail.createBill],
      accessForRole('ADMIN'),
      draftNoUnbilled,
      {
        navigate: vi.fn(),
        onMarkAsSent: vi.fn(),
        onSend: vi.fn(),
        onCancel: vi.fn(),
        onReceive: vi.fn(),
        onViewPdf: vi.fn(),
        onQuickAdd: vi.fn(),
        onEdit: vi.fn(),
        onDeleteOrder: vi.fn(),
        onDeleteItem: vi.fn(),
        onReverseReceipt: vi.fn(),
        onCorrectReceipt: vi.fn(),
        onReplacePart: vi.fn(),
        onUndoReplacement: vi.fn(),
      },
      () => 'record',
    )
    expect(palette.map((item) => ({ id: item.id, disabled: item.disabled }))).toEqual([
      { id: 'purchaseOrder.createBill', disabled: true },
    ])

    const partialWithUnbilled = poRecord({ status: 'PARTIAL', unbilledCount: 2 })
    expect(filterEntityActions([detail.markAsSent, detail.createBill, detail.receive, detail.quickAdd, detail.remove], accessForRole('ADMIN'), partialWithUnbilled).map((a) => a.id)).toEqual([
      'purchaseOrder.createBill',
      'purchaseOrder.receive',
    ])

    const completedWithUnbilled = poRecord({ status: 'COMPLETED', unbilledCount: 1 })
    expect(filterEntityActions([detail.markAsSent, detail.createBill, detail.receive, detail.quickAdd, detail.remove], accessForRole('ADMIN'), completedWithUnbilled).map((a) => a.id)).toEqual([
      'purchaseOrder.createBill',
      'purchaseOrder.receive',
    ])
  })

  it('AUT-1559: disables send and receive, but keeps them visible, for an order without items', () => {
    const detail = createPurchaseOrderDetailActions(passthroughT as TFunction<'finance'>)
    const empty = poRecord({ status: 'DRAFT', items: [] })
    expect(detail.markAsSent.isEnabled(empty)).toBe(false)
    expect(detail.receive.isEnabled(empty)).toBe(false)
    const mode = (a: typeof detail.markAsSent) =>
      typeof a.whenUnavailable === 'function' ? a.whenUnavailable(empty) : a.whenUnavailable
    expect(mode(detail.markAsSent)).toBe('disable')
    expect(mode(detail.receive)).toBe('disable')
    expect(detail.markAsSent.isEnabled(poRecord())).toBe(true)
    expect(detail.receive.isEnabled(poRecord())).toBe(true)
  })

  it('excludes all purchase order and vendor actions from Cmd+K for TECH', () => {
    const poDetail = createPurchaseOrderDetailActions(passthroughT as TFunction<'finance'>)
    const poList = createPurchaseOrderListActions(passthroughT as TFunction<'finance'>)
    const vendorDetail = createVendorDetailActions(passthroughT as TFunction<'finance'>)
    const vendorList = createVendorListActions(passthroughT as TFunction<'finance'>)

    const po = poRecord({ status: 'DRAFT', unbilledCount: 1 })
    const vendor = { id: 'vendor-1', name: 'Nordteile' }

    expect(filterEntityActions([poList.create], accessForRole('TECH'), {})).toEqual([])
    expect(filterEntityActions([poList.remove], accessForRole('TECH'), po)).toEqual([])
    expect(
      filterEntityActions(
        [poDetail.markAsSent, poDetail.createBill, poDetail.receive, poDetail.quickAdd, poDetail.deleteItem, poDetail.remove],
        accessForRole('TECH'),
        po,
      ),
    ).toEqual([])
    expect(filterEntityActions([vendorDetail.importPriceList], accessForRole('SALES'), vendor)).toEqual([])
    expect(filterEntityActions([vendorDetail.importPriceList], accessForRole('ADMIN'), vendor)).toHaveLength(1)
    expect(filterEntityActions([vendorList.create], accessForRole('TECH'), {})).toEqual([])
    expect(filterEntityActions([vendorList.remove], accessForRole('TECH'), vendor)).toEqual([])
    expect(
      filterEntityActions(
        [vendorDetail.importPriceList, vendorDetail.newPurchaseOrder, vendorDetail.newPurchaseBill],
        accessForRole('TECH'),
        vendor,
      ),
    ).toEqual([])
  })

  it('offers "PDF ansehen" for every status to roles that may read orders, and runs onViewPdf', () => {
    const detail = createPurchaseOrderDetailActions(passthroughT as TFunction<'finance'>)
    const completed = poRecord({ status: 'COMPLETED' })
    expect(filterEntityActions([detail.viewPdf], accessForRole('ADMIN'), completed).map((a) => a.id)).toEqual([
      'purchaseOrder.viewPdf',
    ])
    expect(filterEntityActions([detail.viewPdf], accessForRole('TECH'), completed)).toEqual([])
    const onViewPdf = vi.fn()
    detail.viewPdf.run(completed, { onViewPdf } as never)
    expect(onViewPdf).toHaveBeenCalledWith(completed)
  })

  it('exposes deletable line items only when quantity_received is 0', () => {
    const detail = createPurchaseOrderDetailActions(passthroughT as TFunction<'finance'>)
    const po = poRecord({
      items: [
        {
          id: 'item-open',
          catalog_item_id: 'c1',
          quantity: 2,
          quantity_received: 0,
          quantity_over_accepted: 0,
          quantity_rejected: 0,
          unit_cost: '5',
          catalog_item: { id: 'c1', sku: 'SKU-1', name: 'Filter', retail_price: '10', unit: 'pcs', revision: 1 },
        },
        {
          id: 'item-rec',
          catalog_item_id: 'c2',
          quantity: 2,
          quantity_received: 1,
          quantity_over_accepted: 0,
          quantity_rejected: 0,
          unit_cost: '5',
          catalog_item: { id: 'c2', sku: 'SKU-2', name: 'Plug', retail_price: '10', unit: 'pcs', revision: 1 },
        },
      ],
    })
    const children = typeof detail.deleteItem.children === 'function'
      ? detail.deleteItem.children(po, {
          navigate: vi.fn(),
          onMarkAsSent: vi.fn(),
        onSend: vi.fn(),
        onCancel: vi.fn(),
          onReceive: vi.fn(),
          onViewPdf: vi.fn(),
          onQuickAdd: vi.fn(),
          onEdit: vi.fn(),
          onDeleteOrder: vi.fn(),
          onDeleteItem: vi.fn(),
          onReverseReceipt: vi.fn(),
          onCorrectReceipt: vi.fn(),
          onReplacePart: vi.fn(),
          onUndoReplacement: vi.fn(),
        })
      : []

    expect(children.map((c) => c.id)).toEqual(['purchaseOrder.deleteItem.itemopen'])
    expect(children[0]?.destructive).toBe(true)
    expect(children[0]?.confirm).toBeDefined()
  })

  it('formats createBill.label with the live unbilledCount', () => {
    const countingT = (key: string, opts?: { count?: number }) =>
      opts?.count !== undefined ? `${key}:${opts.count}` : key
    const detail = createPurchaseOrderDetailActions(countingT as unknown as TFunction<'finance'>, 3)
    expect(detail.createBill.label).toBe('purchaseOrders.detail.createBill:3')
  })

  it('pushes receive and quick-add from the list and replaces them on the open detail page', () => {
    const navigate = vi.fn()
    openPurchaseOrderDialogParam(navigate, 'po-1', 'purchaseOrder.receive', '/purchase-orders')
    expect(navigate).toHaveBeenCalledWith('/purchase-orders/po-1?action=purchaseOrder.receive', { replace: false })

    openPurchaseOrderDialogParam(navigate, 'po-1', 'purchaseOrder.quickAdd', '/purchase-orders/po-1')
    expect(navigate).toHaveBeenLastCalledWith('/purchase-orders/po-1?action=purchaseOrder.quickAdd', { replace: true })
  })
})

describe('purchase order send for an inactive vendor (AUT-2574)', () => {
  const actions = createPurchaseOrderDetailActions(passthroughT as TFunction<'finance'>)

  it.each(['send', 'markAsSent'] as const)('%s stays enabled for an active vendor', (name) => {
    expect(actions[name].isEnabled(poRecord({ vendor: { is_active: true } }))).toBe(true)
  })

  it.each(['send', 'markAsSent'] as const)('%s is disabled (not hidden) for an inactive vendor', (name) => {
    const record = poRecord({ vendor: { is_active: false } })
    expect(actions[name].isEnabled(record)).toBe(false)
    expect(actions[name].whenUnavailable).toBeTypeOf('function')
  })

  it('receiving goods of an open order stays possible for an inactive vendor', () => {
    expect(actions.receive.isEnabled(poRecord({ status: 'SENT', vendor: { is_active: false } }))).toBe(true)
  })
})

describe('receive without order (AUT-4595)', () => {
  const { receiveWithoutOrder } = createPurchaseOrderListActions(passthroughT as TFunction<'finance'>)

  it('is offered to the back office, which may order and receive', () => {
    expect(receiveWithoutOrder.isAllowed(accessForRole('ADMIN'))).toBe(true)
  })

  it('is not offered to a mechanic', () => {
    expect(receiveWithoutOrder.isAllowed(accessForRole('TECH'))).toBe(false)
  })

  it('opens the page', () => {
    const navigate = vi.fn()
    void receiveWithoutOrder.run({}, { navigate })
    expect(navigate).toHaveBeenCalledWith('/purchase-orders/without-order')
  })
})
