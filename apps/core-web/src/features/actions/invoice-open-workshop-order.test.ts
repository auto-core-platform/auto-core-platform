import { describe, expect, it, vi } from 'vitest'
import type { TFunction } from 'i18next'
import { ENTITY_ACTION_IDS } from './entity-action'
import { invoiceOpenWorkshopOrderAction } from './invoice-actions'

describe('invoiceOpenWorkshopOrderAction (AUT-2634)', () => {
  it('opens the order with the issue action in the URL and issues nothing itself', () => {
    const navigate = vi.fn()
    const action = invoiceOpenWorkshopOrderAction(((key: string) => key) as TFunction<'sales'>)
    expect(action.kind).toBe('navigate')
    void action.run({ id: 'inv-1', status: 'DRAFT', workshop_order_id: 'wo-1' } as never, { navigate })
    expect(navigate).toHaveBeenCalledExactlyOnceWith(`/workshop/orders/wo-1?action=${ENTITY_ACTION_IDS.workOrderIssueInvoice}`)
  })
})
