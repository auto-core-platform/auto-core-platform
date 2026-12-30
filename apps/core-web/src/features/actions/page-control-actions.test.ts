import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { ENTITY_ACTION_IDS, executeEntityAction, findEntityActionById, resolveEntityActionChildren } from './entity-action'
import {
  createAgentProposalDecisionActions,
  createCompleteCheckInAction,
  createPurchaseBillFormActions,
  createPurchaseBillRemoveLineAction,
  createConfirmCheckInOdometerAction,
  createRetryCheckInCreateAction,
  createRetryCheckInUploadsAction,
  createSalesOrderRemoveLineAction,
  createSalesOrderChangeCustomerAction,
  createSalesOrderFinishAction,
  createSalesOrderRetrySaveAction,
  createWorkOrderCreateAction,
  lineRemoveChildId,
} from './page-control-actions'

const t = ((key: string) => key) as unknown as TFunction<never>

describe('page control registry actions (AUT-2724)', () => {
  it('gates the order create action by the order create permission', () => {
    const action = createWorkOrderCreateAction(t as never)

    expect(action.id).toBe(ENTITY_ACTION_IDS.workOrderCreate)
    expect(action.isAllowed(accessForRole('ADMIN'))).toBe(true)
    expect(action.isAllowed(accessForRole('SALES'))).toBe(true)
    expect(action.isAllowed(accessForRole('ACCOUNTING'))).toBe(false)
    expect(action.isAllowed(accessForRole(null))).toBe(false)
  })

  it('runs the create action through the page handler', () => {
    const openCreate = vi.fn()

    executeEntityAction(createWorkOrderCreateAction(t as never), {}, { openCreate })

    expect(openCreate).toHaveBeenCalledTimes(1)
  })

  it('offers "create draft" only to members who may create bills, and disables it while busy', () => {
    const { createDraft } = createPurchaseBillFormActions(t as never)

    expect(createDraft.isAllowed(accessForRole('ADMIN'))).toBe(true)
    expect(createDraft.isAllowed(accessForRole('DEMO'))).toBe(false)
    expect(createDraft.isEnabled({ id: 'new', enabled: false })).toBe(false)
    expect(createDraft.whenUnavailable).toBe('disable')
  })

  it('keeps "add line" labelled for the palette and disabled until an article is staged', () => {
    const { addLine } = createPurchaseBillFormActions(t as never)

    expect(addLine.paletteLabel).toBe('purchaseBills.form.addLineAction')
    expect(addLine.isEnabled({ id: 'new', enabled: false })).toBe(false)
    expect(addLine.isEnabled({ id: 'new', enabled: true })).toBe(true)
  })

  it('names "take all" for the palette and disables it while no delivery is left', () => {
    const { takeAllDeliveries } = createPurchaseBillFormActions(t as never)

    expect(takeAllDeliveries.paletteLabel).toBe('purchaseBills.form.takeAllDeliveriesAction')
    expect(takeAllDeliveries.isAllowed(accessForRole('ACCOUNTING'))).toBe(true)
    expect(takeAllDeliveries.isAllowed(accessForRole('DEMO'))).toBe(false)
    expect(takeAllDeliveries.isEnabled({ id: 'new', enabled: false })).toBe(false)
    expect(takeAllDeliveries.whenUnavailable).toBe('disable')
  })

  it('builds one remove child per line and runs the page handler with the line key', () => {
    const action = createPurchaseBillRemoveLineAction(t as never)
    const record = { id: 'b1', lines: [{ key: 'tmp-1', label: 'Bremsbeläge' }, { key: 'tmp-2', label: 'Öl' }] }
    const removeLine = vi.fn()

    const children = resolveEntityActionChildren(action.children, record, { removeLine }) ?? []
    expect(children.map((child) => child.id)).toEqual([
      lineRemoveChildId(ENTITY_ACTION_IDS.purchaseBillRemoveLine, 'tmp-1'),
      lineRemoveChildId(ENTITY_ACTION_IDS.purchaseBillRemoveLine, 'tmp-2'),
    ])
    expect(children[1].id).toBe('purchaseBill.removeLine.tmp2')

    const second = findEntityActionById([action], children[1].id, record, { removeLine })
    expect(second).not.toBeNull()
    executeEntityAction(second!, record, { removeLine })
    expect(removeLine).toHaveBeenCalledWith('tmp-2')
  })

  it('has nothing to remove on an empty list', () => {
    const action = createPurchaseBillRemoveLineAction(t as never)

    expect(action.isEnabled({ id: 'b1', lines: [] })).toBe(false)
  })

  it('gates approve and reject of agent proposals by their own permissions', () => {
    const { approve, reject } = createAgentProposalDecisionActions(t as never)

    expect(approve.id).toBe(ENTITY_ACTION_IDS.agentProposalApprove)
    expect(reject.id).toBe(ENTITY_ACTION_IDS.agentProposalReject)
    expect(approve.isAllowed(accessForRole('ADMIN'))).toBe(true)
    expect(approve.isAllowed(accessForRole('TECH'))).toBe(false)
    expect(reject.isAllowed(accessForRole('TECH'))).toBe(false)
  })

  it('gates check-in completion and the customer order "done" by their permissions', () => {
    const complete = createCompleteCheckInAction(t as never)
    const finish = createSalesOrderFinishAction(t as never)

    expect(complete.isAllowed(accessForRole('ADMIN'))).toBe(true)
    expect(complete.isAllowed(accessForRole('DEMO'))).toBe(false)
    expect(complete.isEnabled({ id: 'o1', enabled: false })).toBe(false)
    expect(finish.isAllowed(accessForRole('ADMIN'))).toBe(true)
    expect(finish.isAllowed(accessForRole('ACCOUNTING'))).toBe(false)
  })

  it('gates the check-in retries by the create and media permissions', () => {
    const retryCreate = createRetryCheckInCreateAction(t as never)
    const retryUploads = createRetryCheckInUploadsAction(t as never)

    expect(retryCreate.id).toBe(ENTITY_ACTION_IDS.workOrderRetryCheckInCreate)
    expect(retryUploads.id).toBe(ENTITY_ACTION_IDS.workOrderRetryCheckInUploads)
    expect(retryCreate.isAllowed(accessForRole('ADMIN'))).toBe(true)
    expect(retryCreate.isAllowed(accessForRole('DEMO'))).toBe(false)
    expect(retryUploads.isAllowed(accessForRole('ADMIN'))).toBe(true)
    expect(retryUploads.isAllowed(accessForRole('DEMO'))).toBe(false)
  })

  it('lets only roles that may update orders change the customer of an order', () => {
    const change = createSalesOrderChangeCustomerAction(t as never)

    expect(change.id).toBe(ENTITY_ACTION_IDS.salesOrderChangeCustomer)
    expect(change.isAllowed(accessForRole('SALES'))).toBe(true)
    expect(change.isAllowed(accessForRole('ACCOUNTING'))).toBe(false)
  })

  it('lets only roles that may update orders retry a failed save', () => {
    const retry = createSalesOrderRetrySaveAction(t as never)

    expect(retry.id).toBe(ENTITY_ACTION_IDS.salesOrderRetrySave)
    expect(retry.isAllowed(accessForRole('ADMIN'))).toBe(true)
    expect(retry.isAllowed(accessForRole('ACCOUNTING'))).toBe(false)
  })

  it('gates the odometer confirmation by the check-in edit permission', () => {
    const confirm = createConfirmCheckInOdometerAction(t as never)

    expect(confirm.id).toBe(ENTITY_ACTION_IDS.workOrderConfirmCheckInOdometer)
    expect(confirm.isAllowed(accessForRole('ADMIN'))).toBe(true)
    expect(confirm.isAllowed(accessForRole('DEMO'))).toBe(false)
  })

  it('lets either sales-order permission remove a line (the lines card also edits existing orders)', () => {
    const remove = createSalesOrderRemoveLineAction(t as never)

    expect(remove.isAllowed(accessForRole('ADMIN'))).toBe(true)
    expect(remove.isAllowed(accessForRole('ACCOUNTING'))).toBe(false)
  })
})
