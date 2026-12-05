import type { FixtureRole } from '@/access/role-permissions'
import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'

import { ENTITY_ACTION_IDS, filterEntityActions, findEntityActionById } from './entity-action'
import {
  createWorkOrderDetailActions,
  type WorkOrderDetailActionContext,
  type WorkOrderDetailRecord,
} from './work-order-detail-actions'

const t = ((key: string) => key) as unknown as TFunction<'workshop'>
const definitions = createWorkOrderDetailActions(t)
const task = { id: 'task-1', title: 'Ölwechsel' }

function order(overrides: Partial<WorkOrderDetailRecord> = {}): WorkOrderDetailRecord {
  return { id: 'order-1', status: 'IN_PROGRESS', invoice: null, tasks: [task], ...overrides }
}

function visibleIds(role: FixtureRole | null, record: WorkOrderDetailRecord) {
  return filterEntityActions(definitions, accessForRole(role), record).map((action) => action.id)
}

describe('work order detail registry actions', () => {
  it.each([
    ['an open order', order(), [ENTITY_ACTION_IDS.workOrderCheckout], [ENTITY_ACTION_IDS.workOrderOpenInvoice]],
    [
      'a completed order without invoice',
      order({ status: 'COMPLETED' }),
      [ENTITY_ACTION_IDS.workOrderCreateDraftInvoice],
      [ENTITY_ACTION_IDS.workOrderIssueInvoice],
    ],
    [
      'a completed order with a draft invoice',
      order({ status: 'COMPLETED', invoice: { id: 'inv-1' }, invoiceStatus: 'DRAFT' }),
      [ENTITY_ACTION_IDS.workOrderIssueInvoice],
      [ENTITY_ACTION_IDS.workOrderCreateDraftInvoice, ENTITY_ACTION_IDS.workOrderDeleteTask],
    ],
    [
      'an invoiced order',
      order({ status: 'INVOICED', invoice: { id: 'inv-1' }, invoiceStatus: 'ISSUED' }),
      [ENTITY_ACTION_IDS.workOrderOpenInvoice],
      [
        ENTITY_ACTION_IDS.workOrderCheckout,
        ENTITY_ACTION_IDS.workOrderIssueInvoice,
        ENTITY_ACTION_IDS.workOrderAddTask,
        ENTITY_ACTION_IDS.workOrderReopenTask,
      ],
    ],
  ])('offers the page workflow buttons for %s', (_case, record, offered, withheld) => {
    const ids = visibleIds('SALES', record)
    for (const id of offered) expect(ids).toContain(id)
    for (const id of withheld) expect(ids).not.toContain(id)
  })

  // Catches a checkout panel that can no longer be closed after its invoice was issued on the page.
  it('keeps the checkout toggle while the panel is open on an invoiced order', () => {
    const record = order({ status: 'INVOICED', invoice: { id: 'inv-1' }, isCheckoutOpen: true })
    expect(visibleIds('SALES', record)).toContain(ENTITY_ACTION_IDS.workOrderCheckout)
  })

  it.each<[FixtureRole, string[]]>([
    ['TECH', []],
    ['ACCOUNTING', [ENTITY_ACTION_IDS.workOrderCheckout, ENTITY_ACTION_IDS.workOrderCreateWarrantyClaim]],
  ])('gates %s like the page', (role, offered) => {
    const ids = visibleIds(role, order())
    expect(ids).toEqual(expect.arrayContaining(offered))
    expect(ids).not.toContain(ENTITY_ACTION_IDS.workOrderAddTask)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.workOrderDeleteTask)
    if (offered.length === 0) expect(ids).toEqual([])
  })

  it('runs the page handler on the page and opens the order with ?action from Cmd+K', () => {
    const navigate = vi.fn()
    const toggleCheckout = vi.fn()
    const requestDeleteTask = vi.fn()
    const record = order()
    const deleteId = `${ENTITY_ACTION_IDS.workOrderDeleteTask}.task1`

    const pageContext: WorkOrderDetailActionContext = { navigate, page: { toggleCheckout, requestDeleteTask } }
    findEntityActionById(definitions, ENTITY_ACTION_IDS.workOrderCheckout, record, pageContext)?.run(record, pageContext)
    findEntityActionById(definitions, deleteId, record, pageContext)?.run(record, pageContext)
    expect(toggleCheckout).toHaveBeenCalledTimes(1)
    expect(requestDeleteTask).toHaveBeenCalledWith('task-1')
    expect(navigate).not.toHaveBeenCalled()

    const paletteContext: WorkOrderDetailActionContext = { navigate }
    for (const id of [ENTITY_ACTION_IDS.workOrderCheckout, deleteId, ENTITY_ACTION_IDS.workOrderCreateWarrantyClaim]) {
      findEntityActionById(definitions, id, record, paletteContext)?.run(record, paletteContext)
    }
    expect(navigate.mock.calls).toEqual([
      ['/workshop/orders/order-1?action=workOrder.checkout'],
      ['/workshop/orders/order-1?action=workOrder.deleteTask.task1'],
      ['/workshop/orders/order-1/garantie-kulanz?action=workOrder.createWarrantyClaim'],
    ])
  })
})
