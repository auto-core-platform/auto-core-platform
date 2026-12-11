import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { ENTITY_ACTION_IDS, filterEntityActions } from './entity-action'
import { createWorkOrderRescheduleNoticeActions } from './work-order-reschedule-notice-actions'

const t = ((key: string) => key) as TFunction<'workshop'>
const definitions = createWorkOrderRescheduleNoticeActions(t)

function ids(role: Parameters<typeof accessForRole>[0], customerNotInformed: boolean) {
  return filterEntityActions(definitions, accessForRole(role), { orderId: 'o1', customerNotInformed }).map(
    (action) => action.id,
  )
}

describe('work order reschedule notice action (AUT-2078)', () => {
  it('is offered for an open case to members who may update orders', () => {
    expect(ids('SALES', true)).toEqual([ENTITY_ACTION_IDS.workOrderInformRescheduledCustomer])
  })

  it('is withheld without an open case or without the permission', () => {
    expect(ids('SALES', false)).toEqual([])
    expect(ids('TECH', true)).toEqual([])
  })

  it('opens the page dialog, or the order with the action id when the page is not open', () => {
    const [action] = definitions
    const record = { orderId: 'o1', customerNotInformed: true }
    const navigate = vi.fn()
    const open = vi.fn()
    action.run(record, { navigate, page: { open } })
    expect(open).toHaveBeenCalledTimes(1)
    expect(navigate).not.toHaveBeenCalled()

    action.run(record, { navigate })
    expect(navigate).toHaveBeenCalledWith('/workshop/orders/o1?action=workOrder.informRescheduledCustomer')
  })
})
