import { describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { SalesOrder } from '@/api/types'
import {
  canDeleteSalesOrder,
  isSalesOrderDraftDeletable,
} from './action-role-predicates'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import {
  createSalesOrderDeliveryReturnAction,
  createSalesOrderPartialInvoiceAction,
  createSalesOrderRowActions,
} from './sales-order-row-actions'
import { ENTITY_ACTION_IDS, filterEntityActions, toDataTableContextActions } from './entity-action'

const t = ((key: string) => key) as import('i18next').TFunction<'sales'>

const draftOrder = {
  id: 'so-1',
  status: 'DRAFT',
  invoice: null,
  items: [{ id: 'line-1' }],
} as unknown as SalesOrder

const confirmedOrder = {
  id: 'so-2',
  status: 'CONFIRMED',
  invoice: null,
  items: [{ id: 'line-1' }],
} as unknown as SalesOrder

describe('sales order row actions', () => {
  it('offers invoice creation on a draft with the existing draft confirmation', () => {
    const action = filterEntityActions(createSalesOrderRowActions(t), accessForRole('SALES'), draftOrder)
      .find(({ id }) => id === 'salesOrder.createInvoice')
    expect(action?.confirm).toEqual(expect.any(Function))
    expect(typeof action?.confirm === 'function' && action.confirm(draftOrder)).toMatchObject({
      description: 'orders.detail.createInvoiceDraftConfirm',
    })
  })

  it('names the lines with a price warning in the invoice question of a list row (AUT-3378)', () => {
    const order = {
      ...draftOrder,
      items: [
        { id: 'l1', description: 'Filter', total: '20', below_cost: true },
        { id: 'l2', description: 'Zugabe', total: '0', below_cost: false },
        { id: 'l3', description: 'Belag', total: '90', below_cost: false },
      ],
    } as unknown as SalesOrder
    const action = createSalesOrderRowActions(t).find(({ id }) => id === 'salesOrder.createInvoice')!
    const prompt = typeof action.confirm === 'function' ? action.confirm(order) : null
    expect(prompt?.description).toContain('• Filter: orders.priceWarning.belowMinimum')
    expect(prompt?.description).toContain('• Zugabe: orders.priceWarning.zero')
    expect(prompt?.description).not.toContain('Belag')
    const partial = createSalesOrderPartialInvoiceAction(t)
    const partialPrompt = typeof partial.confirm === 'function' ? partial.confirm(order) : null
    expect(partialPrompt?.description).toContain('orders.detail.partial.confirm')
    expect(partialPrompt?.description).toContain('• Filter: orders.priceWarning.belowMinimum')
  })

  it('offers no step on a delivered order (AUT-4530)', () => {
    const delivered = {
      ...confirmedOrder,
      status: 'DELIVERED',
      items: [{ id: 'line-1', catalog_item_id: 'part-1', quantity: '2', picked_quantity: '1' }],
    } as unknown as SalesOrder
    expect(createSalesOrderRowActions(t).filter((action) => action.isEnabled(delivered))).toEqual([])
    const palette = mapRegistryActionsToPalette(createSalesOrderRowActions(t), accessForRole('OWNER'), delivered, {} as never, () => '')
    expect(palette).toEqual([])
  })

  it('offers the return of a delivery only while the server does, to who may invoice, and not in the list row (AUT-4534)', () => {
    const action = createSalesOrderDeliveryReturnAction(t)
    const withDelivery = (delivery: unknown) => ({ ...confirmedOrder, status: 'DELIVERED', delivery }) as unknown as SalesOrder
    expect(action.isEnabled(withDelivery({ return_offered: true }))).toBe(true)
    expect(action.isEnabled(withDelivery({ return_offered: false }))).toBe(false)
    expect(action.isEnabled(withDelivery(null))).toBe(false)
    expect(action.isAllowed(accessForRole('SALES'))).toBe(true)
    expect(action.isAllowed(accessForRole('ACCOUNTING'))).toBe(false)
    expect(createSalesOrderRowActions(t).map(({ id }) => id)).not.toContain(action.id)
  })

  it('disables invoice creation for an order without items (AUT-1630)', () => {
    const empty = { ...draftOrder, items: [] } as unknown as SalesOrder
    const action = createSalesOrderRowActions(t).find(({ id }) => id === 'salesOrder.createInvoice')!
    expect(action.isEnabled(empty)).toBe(false)
    expect(action.whenUnavailable).toEqual(expect.any(Function))
    expect(typeof action.whenUnavailable === 'function' && action.whenUnavailable(empty)).toBe('disable')
    expect(action.isEnabled(draftOrder)).toBe(true)
  })

  it('opens the existing invoice instead of creating one, without a confirmation', () => {
    const withInvoice = { ...confirmedOrder, invoice: { id: 'inv-1', invoice_number: null, status: 'DRAFT' } } as unknown as SalesOrder
    const action = createSalesOrderRowActions(t).find(({ id }) => id === 'salesOrder.createInvoice')!
    expect(action.labelFor?.(withInvoice)).toBe('orders.detail.openInvoiceDraft')
    expect(action.labelFor?.(confirmedOrder)).toBe('orders.detail.createInvoice')
    expect(typeof action.confirm === 'function' && action.confirm(withInvoice)).toBeNull()
    const navigate = vi.fn()
    const onCreateInvoice = vi.fn()
    void action.run?.(withInvoice, { navigate, onCreateInvoice, onDelete: vi.fn(), t })
    expect(navigate).toHaveBeenCalledWith('/sales/invoices/inv-1/edit')
    expect(onCreateInvoice).not.toHaveBeenCalled()
  })

  it.each(['FINALIZED', 'ISSUED', 'PAID', 'CANCELLED'])('opens a %s invoice in its detail with the matching label', (status) => {
    const issued = { ...confirmedOrder, invoice: { id: 'inv-2', invoice_number: 'RE-2026-0012', status } } as unknown as SalesOrder
    const action = createSalesOrderRowActions(t).find(({ id }) => id === 'salesOrder.createInvoice')!
    expect(action.labelFor?.(issued)).toBe('orders.detail.openInvoice')
    const navigate = vi.fn()
    void action.run?.(issued, { navigate, onCreateInvoice: vi.fn(), onDelete: vi.fn(), t })
    expect(navigate).toHaveBeenCalledWith('/sales/invoices/inv-2')
  })

  const definitions = createSalesOrderRowActions(t)

  it('hides a record action in Cmd+K exactly when the page hides it', () => {
    for (const role of ['OWNER', 'ADMIN', 'TECH', 'SALES', 'DEMO'] as const) {
      const access = accessForRole(role)
      const onPage = filterEntityActions(definitions, access, draftOrder).map(({ id }) => id)
      const inPalette = mapRegistryActionsToPalette(definitions, access, draftOrder, {} as never, () => '')
        .filter((action) => !action.disabled)
        .map(({ id }) => id)
      expect(inPalette, role).toEqual(onPage)
    }
    expect(
      mapRegistryActionsToPalette(definitions, accessForRole('TECH'), draftOrder, {} as never, () => '').map(
        ({ id }) => id,
      ),
    ).not.toContain('salesOrder.delete')
  })

  it('gates delete to back-office roles and draft orders without an invoice', () => {
    expect(canDeleteSalesOrder(accessForRole('TECH'))).toBe(false)
    expect(canDeleteSalesOrder(accessForRole('SALES'))).toBe(true)
    expect(isSalesOrderDraftDeletable(draftOrder)).toBe(true)
    expect(isSalesOrderDraftDeletable(confirmedOrder)).toBe(false)
    expect(isSalesOrderDraftDeletable({ ...draftOrder, invoice: { id: 'inv-1' } } as SalesOrder)).toBe(
      false,
    )

    const allowed = filterEntityActions(definitions, accessForRole('ADMIN'), draftOrder)
    expect(allowed.map((action) => action.id)).toEqual([
      ENTITY_ACTION_IDS.salesOrderAdvanceStatus,
      ENTITY_ACTION_IDS.salesOrderCreateInvoice,
      ENTITY_ACTION_IDS.salesOrderCancel,
      ENTITY_ACTION_IDS.salesOrderDelete,
    ])
    expect(filterEntityActions(definitions, accessForRole('TECH'), draftOrder)).toEqual([])
    expect(filterEntityActions(definitions, accessForRole('ADMIN'), confirmedOrder).map(({ id }) => id)).toEqual([
      ENTITY_ACTION_IDS.salesOrderAdvanceStatus,
      ENTITY_ACTION_IDS.salesOrderCreateInvoice,
      ENTITY_ACTION_IDS.salesOrderCancel,
    ])
  })

  it('offers cancel until an invoice exists and hides every further step once cancelled (AUT-3360)', () => {
    const cancel = definitions.find((action) => action.id === ENTITY_ACTION_IDS.salesOrderCancel)!
    const cancelled = { ...confirmedOrder, status: 'CANCELLED' } as SalesOrder
    expect(cancel.isEnabled(draftOrder)).toBe(true)
    expect(cancel.isEnabled(confirmedOrder)).toBe(true)
    expect(cancel.isEnabled({ ...confirmedOrder, invoice: { id: 'inv-1' } } as SalesOrder)).toBe(false)
    expect(cancel.isEnabled({ ...confirmedOrder, status: 'INVOICED' })).toBe(false)
    expect(cancel.isEnabled(cancelled)).toBe(false)
    expect(filterEntityActions(definitions, accessForRole('ACCOUNTING'), confirmedOrder)).toEqual([])
    expect(filterEntityActions(definitions, accessForRole('ADMIN'), cancelled)).toEqual([])
  })

  it('opens the cancel dialog from the page, else links to the detail page', () => {
    const cancel = definitions.find((action) => action.id === ENTITY_ACTION_IDS.salesOrderCancel)!
    const onCancel = vi.fn()
    const navigate = vi.fn()
    void cancel.run(confirmedOrder, { navigate, onCancel } as never)
    expect(onCancel).toHaveBeenCalledWith(confirmedOrder)
    expect(navigate).not.toHaveBeenCalled()
    void cancel.run(confirmedOrder, { navigate } as never)
    expect(navigate).toHaveBeenCalledWith(`/sales-orders/${confirmedOrder.id}?action=salesOrder.cancel`)
  })

  it('configures confirm on delete and calls the delete handler', () => {
    const del = definitions.find((action) => action.id === ENTITY_ACTION_IDS.salesOrderDelete)
    expect(del?.destructive).toBe(true)
    expect(del?.confirm).toEqual({
      title: 'orders.list.deleteConfirmTitle',
      description: 'orders.list.deleteConfirm',
      confirmLabel: 'shared.delete',
    })

    const onDelete = vi.fn()
    del?.run(draftOrder, { navigate: vi.fn(), onDelete, t })
    expect(onDelete).toHaveBeenCalledWith('so-1')
  })

  describe('Kommissionierung zurücksetzen', () => {
    const pickedOrder = {
      ...confirmedOrder,
      items: [{ id: 'line-1', picked_quantity: '3' }],
    } as unknown as SalesOrder
    const releaseId = ENTITY_ACTION_IDS.salesOrderReleasePicks

    it('is offered on an order with picks to back-office roles only', () => {
      for (const role of ['OWNER', 'ADMIN', 'SALES'] as const) {
        expect(filterEntityActions(definitions, accessForRole(role), pickedOrder).map(({ id }) => id)).toContain(
          releaseId,
        )
      }
      for (const role of ['TECH', 'DEMO'] as const) {
        expect(filterEntityActions(definitions, accessForRole(role), pickedOrder).map(({ id }) => id)).not.toContain(
          releaseId,
        )
      }
    })

    it('offers "Alles bereitgelegt" only while an article line is open and no invoice is issued (AUT-3372)', () => {
      const admin = accessForRole('ADMIN')
      const open = {
        ...confirmedOrder,
        items: [{ id: 'line-1', catalog_item_id: 'cat-1', quantity: '3', picked_quantity: '1' }],
      } as unknown as SalesOrder
      const offered = (order: SalesOrder) =>
        filterEntityActions(definitions, admin, order).some(({ id }) => id === ENTITY_ACTION_IDS.salesOrderPick)

      expect(offered(open)).toBe(true)
      expect(offered({ ...open, invoice: { id: 'inv-1', status: 'DRAFT' } } as SalesOrder)).toBe(true)
      expect(offered({ ...open, invoice: { id: 'inv-1', status: 'ISSUED' } } as SalesOrder)).toBe(false)
      expect(offered({ ...open, status: 'CANCELLED' } as SalesOrder)).toBe(false)
      expect(offered({ ...open, status: 'QUOTE' } as SalesOrder)).toBe(false)
      expect(offered(pickedOrder)).toBe(false)
    })

    it('stays hidden without picks and on invoiced orders', () => {
      const admin = accessForRole('ADMIN')
      expect(filterEntityActions(definitions, admin, draftOrder).map(({ id }) => id)).not.toContain(releaseId)
      const invoiced = { ...pickedOrder, status: 'INVOICED' } as SalesOrder
      expect(filterEntityActions(definitions, admin, invoiced).map(({ id }) => id)).not.toContain(releaseId)
    })

    it('is reachable from Cmd+K exactly like on the page and runs the handler', () => {
      for (const role of ['OWNER', 'SALES', 'TECH'] as const) {
        const access = accessForRole(role)
        const onPage = filterEntityActions(definitions, access, pickedOrder).map(({ id }) => id)
        const inPalette = mapRegistryActionsToPalette(definitions, access, pickedOrder, {} as never, () => '')
          .filter((action) => !action.disabled)
          .map(({ id }) => id)
        expect(inPalette, role).toEqual(onPage)
      }
      const onReleasePicks = vi.fn()
      definitions
        .find((action) => action.id === releaseId)
        ?.run(pickedOrder, { navigate: vi.fn(), onDelete: vi.fn(), onReleasePicks, t })
      expect(onReleasePicks).toHaveBeenCalledWith('so-2')
    })
  })

  describe('Status weiterschalten', () => {
    const advanceId = ENTITY_ACTION_IDS.salesOrderAdvanceStatus
    const advance = definitions.find((action) => action.id === advanceId)!
    const at = (status: string) => ({ ...confirmedOrder, status }) as unknown as SalesOrder

    it('offers exactly the next step per status and nothing after COMPLETED', () => {
      expect(advance.labelFor?.(at('DRAFT'))).toBe('orders.detail.advance.confirm')
      expect(advance.labelFor?.(at('CONFIRMED'))).toBe('orders.detail.advance.start')
      expect(advance.labelFor?.(at('IN_PROGRESS'))).toBe('orders.detail.advance.complete')
      const admin = accessForRole('ADMIN')
      for (const status of ['DRAFT', 'CONFIRMED', 'IN_PROGRESS']) {
        expect(filterEntityActions(definitions, admin, at(status)).map(({ id }) => id)).toContain(advanceId)
      }
      for (const status of ['COMPLETED', 'INVOICED']) {
        expect(filterEntityActions(definitions, admin, at(status)).map(({ id }) => id)).not.toContain(advanceId)
      }
    })

    it('runs the handler with the next status', () => {
      const onAdvanceStatus = vi.fn()
      const base = { navigate: vi.fn(), onDelete: vi.fn(), onAdvanceStatus, t }
      advance.run(at('DRAFT'), base)
      advance.run(at('CONFIRMED'), base)
      advance.run(at('IN_PROGRESS'), base)
      expect(onAdvanceStatus.mock.calls).toEqual([
        ['so-2', 'CONFIRMED'],
        ['so-2', 'IN_PROGRESS'],
        ['so-2', 'COMPLETED'],
      ])
    })

    it('shows the step label per status in the row menu and sends the next status on click', () => {
      const onAdvanceStatus = vi.fn()
      const admin = accessForRole('ADMIN')
      const labelAt = (status: string) =>
        toDataTableContextActions(definitions, admin, at(status), { navigate: vi.fn(), onDelete: vi.fn(), onAdvanceStatus, t })
          .find(({ id }) => id === advanceId)
      expect(labelAt('DRAFT')?.label).toBe('orders.detail.advance.confirm')
      expect(labelAt('CONFIRMED')?.label).toBe('orders.detail.advance.start')
      expect(labelAt('IN_PROGRESS')?.label).toBe('orders.detail.advance.complete')
      expect(labelAt('COMPLETED')).toBeUndefined()
      labelAt('CONFIRMED')?.onClick(at('CONFIRMED'))
      expect(onAdvanceStatus).toHaveBeenCalledWith('so-2', 'IN_PROGRESS')
    })

    it('needs sales.order.update and is in Cmd+K exactly like on the page', () => {
      for (const role of ['OWNER', 'ADMIN', 'SALES', 'TECH', 'DEMO'] as const) {
        const access = accessForRole(role)
        const onPage = filterEntityActions(definitions, access, confirmedOrder).map(({ id }) => id)
        const inPalette = mapRegistryActionsToPalette(definitions, access, confirmedOrder, {} as never, () => '')
          .filter((action) => !action.disabled)
          .map(({ id }) => id)
        expect(inPalette, role).toEqual(onPage)
        expect(onPage.includes(advanceId), role).toBe(['OWNER', 'ADMIN', 'SALES'].includes(role))
      }
    })
  })
})
