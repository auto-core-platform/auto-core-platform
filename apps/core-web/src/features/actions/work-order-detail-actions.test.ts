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
      [ENTITY_ACTION_IDS.workOrderIssueInvoice, ENTITY_ACTION_IDS.workOrderDeleteTask],
      [ENTITY_ACTION_IDS.workOrderCreateDraftInvoice],
    ],
    [
      'a reopened order with a draft invoice (AUT-4051)',
      order({ status: 'IN_PROGRESS', invoice: { id: 'inv-1' }, invoiceStatus: 'DRAFT' }),
      [ENTITY_ACTION_IDS.workOrderDeleteTask, ENTITY_ACTION_IDS.workOrderDiscardDraftInvoice],
      [ENTITY_ACTION_IDS.workOrderIssueInvoice],
    ],
    [
      'a completed order with an issued split invoice',
      order({ status: 'COMPLETED', invoice: { id: 'inv-1' }, invoiceStatus: 'ISSUED' }),
      [],
      [ENTITY_ACTION_IDS.workOrderDeleteTask],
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
    [
      'a cancelled order (AUT-4826)',
      order({ status: 'CANCELLED' }),
      [],
      [ENTITY_ACTION_IDS.workOrderCheckout, ENTITY_ACTION_IDS.workOrderAddTask, ENTITY_ACTION_IDS.workOrderDeleteTask],
    ],
  ])('offers the page workflow buttons for %s', (_case, record, offered, withheld) => {
    const ids = visibleIds('SALES', record)
    for (const id of offered) expect(ids).toContain(id)
    for (const id of withheld) expect(ids).not.toContain(id)
  })

  it.each<[string, FixtureRole, Partial<WorkOrderDetailRecord>, boolean]>([
    ['a draft invoice', 'SALES', { invoice: { id: 'inv-1' }, invoiceStatus: 'DRAFT' }, true],
    ['no invoice', 'SALES', {}, false],
    ['an issued invoice', 'SALES', { invoice: { id: 'inv-1' }, invoiceStatus: 'ISSUED' }, false],
    ['a draft without invoice read', 'TECH', { invoice: { id: 'inv-1' }, invoiceStatus: 'DRAFT' }, false],
  ])('WHEN the order has %s and the role is %s THEN "Vorschau" is offered accordingly (AUT-3336)', (_case, role, state, offered) => {
    const ids = visibleIds(role, order({ status: 'COMPLETED', ...state }))
    expect(ids.includes(ENTITY_ACTION_IDS.workOrderPreviewDraftInvoice)).toBe(offered)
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

  it.each<[string, FixtureRole, Partial<WorkOrderDetailRecord>, boolean]>([
    ['with an open task', 'SALES', {}, true],
    ['with all tasks done', 'SALES', { tasks: [{ ...task, status: 'DONE' }] }, false],
    ['without a task', 'SALES', { tasks: [] }, false],
    ['that is completed', 'SALES', { status: 'COMPLETED' }, false],
    ['with an open task', 'ACCOUNTING', {}, false],
  ])('offers "Fertigmelden" on an order %s to %s accordingly', (_case, role, state, offered) => {
    expect(visibleIds(role, order(state)).includes(ENTITY_ACTION_IDS.workOrderFinish)).toBe(offered)
  })

  it('withholds invoice draft and task reopen from ACCOUNTING on a completed order, and offers them to SALES (AUT-2406)', () => {
    const record = order({ status: 'COMPLETED' })
    const accounting = visibleIds('ACCOUNTING', record)
    expect(accounting).not.toContain(ENTITY_ACTION_IDS.workOrderCreateDraftInvoice)
    expect(accounting.some((id) => id.startsWith(ENTITY_ACTION_IDS.workOrderReopenTask))).toBe(false)
    const sales = visibleIds('SALES', record)
    expect(sales).toContain(ENTITY_ACTION_IDS.workOrderCreateDraftInvoice)
    expect(sales.some((id) => id.startsWith(ENTITY_ACTION_IDS.workOrderReopenTask))).toBe(true)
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

describe('add campaign task registry action', () => {
  const targets = [{ id: 'aaaa-1111', label: 'Recall SYN-9 Synthetic recall' }]
  const childId = `${ENTITY_ACTION_IDS.workOrderAddNoticeTask}.aaaa1111`

  it('runs the page handler with the notice id on the page and links to the order page from the palette', () => {
    const record = order({ noticeTargets: targets })
    const addNoticeTask = vi.fn()
    const navigate = vi.fn()

    const pageContext: WorkOrderDetailActionContext = { navigate, page: { addNoticeTask } }
    findEntityActionById(definitions, childId, record, pageContext)?.run(record, pageContext)
    expect(addNoticeTask).toHaveBeenCalledExactlyOnceWith('aaaa-1111')
    expect(navigate).not.toHaveBeenCalled()

    const paletteContext: WorkOrderDetailActionContext = { navigate }
    findEntityActionById(definitions, childId, record, paletteContext)?.run(record, paletteContext)
    expect(navigate).toHaveBeenCalledExactlyOnceWith('/workshop/orders/order-1?action=workOrder.addNoticeTask.aaaa1111')
  })

  it.each<[FixtureRole, WorkOrderDetailRecord, boolean]>([
    ['SALES', order({ noticeTargets: targets }), true],
    ['TECH', order({ noticeTargets: targets }), false],
    ['SALES', order(), false],
    ['SALES', order({ status: 'INVOICED', noticeTargets: targets }), false],
  ])('offers it to %s only with open targets on an open order (%#)', (role, record, offered) => {
    expect(visibleIds(role, record).includes(ENTITY_ACTION_IDS.workOrderAddNoticeTask)).toBe(offered)
  })
})


describe('add package registry action', () => {
  const childId = `${ENTITY_ACTION_IDS.workOrderAddPackage}.task1`

  it('opens the package picker of the task on the page and via ?action from Cmd+K', () => {
    const navigate = vi.fn()
    const openPackagePicker = vi.fn()
    const record = order()
    const pageContext: WorkOrderDetailActionContext = { navigate, page: { openPackagePicker } }
    findEntityActionById(definitions, childId, record, pageContext)?.run(record, pageContext)
    expect(openPackagePicker).toHaveBeenCalledWith('task-1')

    const paletteContext: WorkOrderDetailActionContext = { navigate }
    findEntityActionById(definitions, childId, record, paletteContext)?.run(record, paletteContext)
    expect(navigate).toHaveBeenCalledWith('/workshop/orders/order-1?action=workOrder.addPackage.task1')
  })

  it('is back office only and hidden once the order is invoiced', () => {
    expect(visibleIds('TECH', order())).not.toContain(ENTITY_ACTION_IDS.workOrderAddPackage)
    expect(visibleIds('ADMIN', order())).toContain(ENTITY_ACTION_IDS.workOrderAddPackage)
    expect(visibleIds('ADMIN', order({ status: 'INVOICED' }))).not.toContain(ENTITY_ACTION_IDS.workOrderAddPackage)
  })
})

describe('add deduction registry action (AUT-4378)', () => {
  const childId = `${ENTITY_ACTION_IDS.workOrderAddDeduction}.task1`

  it('opens the dialog of the task on the page and via ?action from Cmd+K', () => {
    const navigate = vi.fn()
    const openDeductionDialog = vi.fn()
    const record = order()
    const pageContext: WorkOrderDetailActionContext = { navigate, page: { openDeductionDialog } }
    findEntityActionById(definitions, childId, record, pageContext)?.run(record, pageContext)
    expect(openDeductionDialog).toHaveBeenCalledWith('task-1')

    const paletteContext: WorkOrderDetailActionContext = { navigate }
    findEntityActionById(definitions, childId, record, paletteContext)?.run(record, paletteContext)
    expect(navigate).toHaveBeenCalledWith('/workshop/orders/order-1?action=workOrder.addDeduction.task1')
  })

  it('is back office only and hidden once the order is invoiced', () => {
    expect(visibleIds('TECH', order())).not.toContain(ENTITY_ACTION_IDS.workOrderAddDeduction)
    expect(visibleIds('ADMIN', order())).toContain(ENTITY_ACTION_IDS.workOrderAddDeduction)
    expect(visibleIds('ADMIN', order({ status: 'INVOICED' }))).not.toContain(ENTITY_ACTION_IDS.workOrderAddDeduction)
  })
})

describe('take back intake registry action (AUT-3915)', () => {
  it.each<[string, Partial<WorkOrderDetailRecord>, boolean]>([
    ['an accepted appointment', { status: 'INTAKE', intakeUndoOffered: true }, true],
    ['a walk-in order', { status: 'INTAKE', intakeUndoOffered: false }, false],
    ['a started order', { status: 'IN_PROGRESS', intakeUndoOffered: true }, false],
  ])('offers it for %s accordingly', (_case, state, offered) => {
    expect(visibleIds('SALES', order(state)).includes(ENTITY_ACTION_IDS.workOrderIntakeUndo)).toBe(offered)
  })
})

describe('work order cancel action (AUT-2499)', () => {
  const cancel = ENTITY_ACTION_IDS.workOrderCancel

  it('is offered before work starts, for roles that may update orders and tasks only', () => {
    const early = order({ status: 'INTAKE', tasks: [{ ...task, status: 'NOT_STARTED' }] })
    expect(visibleIds('ADMIN', early)).toContain(cancel)
    expect(visibleIds('SALES', early)).toContain(cancel)
    expect(visibleIds('ACCOUNTING', early)).not.toContain(cancel)
    expect(visibleIds('TECH', early)).not.toContain(cancel)
  })

  it('is hidden once work started, after invoicing and for stock preparation', () => {
    expect(visibleIds('ADMIN', order())).not.toContain(cancel)
    expect(visibleIds('ADMIN', order({ status: 'INTAKE', tasks: [{ ...task, status: 'IN_PROGRESS' }] }))).not.toContain(cancel)
    expect(visibleIds('ADMIN', order({ status: 'INVOICED' }))).not.toContain(cancel)
    expect(visibleIds('ADMIN', order({ status: 'SCHEDULED', purpose: 'STOCK_PREP' }))).not.toContain(cancel)
  })

  it('runs the page handler, and opens the order page with its id from the palette', () => {
    const record = order({ status: 'INTAKE' })
    const requestCancel = vi.fn()
    const navigate = vi.fn()
    const pageContext = { navigate, page: { requestCancel } } as unknown as WorkOrderDetailActionContext
    findEntityActionById(definitions, cancel, record, pageContext)?.run(record, pageContext)
    expect(requestCancel).toHaveBeenCalledTimes(1)
    const paletteContext = { navigate } as unknown as WorkOrderDetailActionContext
    findEntityActionById(definitions, cancel, record, paletteContext)?.run(record, paletteContext)
    expect(navigate).toHaveBeenCalledWith(expect.stringContaining(`action=${encodeURIComponent(cancel)}`))
  })
})

describe('work order stop-work action (AUT-3202)', () => {
  const abort = ENTITY_ACTION_IDS.workOrderAbort

  it('replaces cancel once work started, for roles that may update orders and tasks', () => {
    expect(visibleIds('ADMIN', order())).toContain(abort)
    expect(visibleIds('ADMIN', order({ status: 'INTAKE', tasks: [{ ...task, status: 'IN_PROGRESS' }] }))).toContain(abort)
    expect(visibleIds('ACCOUNTING', order())).not.toContain(abort)
    expect(visibleIds('ADMIN', order({ status: 'INTAKE', tasks: [{ ...task, status: 'NOT_STARTED' }] }))).not.toContain(abort)
    expect(visibleIds('ADMIN', order({ status: 'INVOICED' }))).not.toContain(abort)
    expect(visibleIds('ADMIN', order({ purpose: 'STOCK_PREP' }))).not.toContain(abort)
  })

  it('runs the page handler', () => {
    const record = order()
    const requestAbort = vi.fn()
    const context = { navigate: vi.fn(), page: { requestAbort } } as unknown as WorkOrderDetailActionContext
    findEntityActionById(definitions, abort, record, context)?.run(record, context)
    expect(requestAbort).toHaveBeenCalledTimes(1)
  })
})
