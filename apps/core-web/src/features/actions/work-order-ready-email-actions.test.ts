import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { ENTITY_ACTION_IDS, filterEntityActions } from './entity-action'
import {
  createWorkOrderReadyEmailActions,
  type WorkOrderReadyEmailActionContext,
} from './work-order-ready-email-actions'

const t = ((key: string) => key) as TFunction<'workshop'>
const definitions = createWorkOrderReadyEmailActions(t)

function ids(role: Parameters<typeof accessForRole>[0], noticeCode: string | null) {
  const record = { orderId: 'o1', noticeCode: noticeCode as never }
  return filterEntityActions(definitions, accessForRole(role), record).map((action) => action.id)
}

describe('work order ready email actions (AUT-2028)', () => {
  it('offers confirm and phone for an unconfirmed email, never resend', () => {
    expect(ids('SALES', 'BLOCKED_EMAIL_NOT_CONFIRMED')).toEqual([
      ENTITY_ACTION_IDS.workOrderConfirmReadyEmail,
      ENTITY_ACTION_IDS.workOrderReadyPhoneInformed,
    ])
  })

  it('offers resend and phone after a failed delivery', () => {
    expect(ids('SALES', 'FAILED')).toEqual([
      ENTITY_ACTION_IDS.workOrderResendReadyEmail,
      ENTITY_ACTION_IDS.workOrderReadyPhoneInformed,
    ])
  })

  it('offers nothing without a notice, while queued, without a customer or for a role without the permission', () => {
    expect(ids('SALES', null)).toEqual([])
    expect(ids('SALES', 'QUEUED')).toEqual([])
    expect(ids('SALES', 'BLOCKED_NO_CUSTOMER')).toEqual([])
    expect(ids('TECH', 'BLOCKED_EMAIL_NOT_CONFIRMED')).toEqual([])
  })

  it('runs the page handler, or opens the order with the action id when the page is not open', () => {
    const confirm = definitions.find((action) => action.id === ENTITY_ACTION_IDS.workOrderConfirmReadyEmail)!
    const record = { orderId: 'o1', noticeCode: 'BLOCKED_EMAIL_NOT_CONFIRMED' as const }
    const navigate = vi.fn()
    const confirmEmail = vi.fn()
    const withPage: WorkOrderReadyEmailActionContext = { navigate, page: { confirmEmail } }

    confirm.run(record, withPage)
    expect(confirmEmail).toHaveBeenCalledTimes(1)
    expect(navigate).not.toHaveBeenCalled()

    confirm.run(record, { navigate })
    expect(navigate).toHaveBeenCalledWith(`/workshop/orders/o1?action=${ENTITY_ACTION_IDS.workOrderConfirmReadyEmail}`)
  })
})
