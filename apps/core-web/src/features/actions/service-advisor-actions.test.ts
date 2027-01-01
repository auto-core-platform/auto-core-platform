import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { resolveEntityActionChildren } from './entity-action'
import {
  createBulkServiceAdvisorAction,
  createServiceAdvisorAction,
  isServiceAdvisorLocked,
  MAX_BULK_SERVICE_ADVISOR_ORDERS,
} from './service-advisor-actions'

const people = [{ id: 'e1', name: 'Eva' }, { id: 'e2', name: 'Zoe' }]
const labels = { action: 'Change', none: 'Nobody' }
const order = { id: 'o1' }

describe('service advisor action (AUT-4906)', () => {
  it('offers nobody and every person, the current one disabled, and saves the choice', async () => {
    const action = createServiceAdvisorAction('e1', false, people, labels)
    const changeAdvisor = vi.fn()
    const children = resolveEntityActionChildren(action.children, order, { changeAdvisor }) ?? []

    expect(children.map((child) => [child.label, child.isEnabled?.(order)])).toEqual([
      ['Nobody', true],
      ['Eva', false],
      ['Zoe', true],
    ])
    await children[0].run?.(order, { changeAdvisor })
    await children[2].run?.(order, { changeAdvisor })
    expect(changeAdvisor.mock.calls).toEqual([[null], ['e2']])
  })

  it('is not offered on a locked order or without the rights', () => {
    expect(createServiceAdvisorAction(null, true, people, labels).isEnabled(order)).toBe(false)
    const { isAllowed } = createServiceAdvisorAction(null, false, people, labels)
    expect(isAllowed(accessForRole('SALES'))).toBe(true)
    expect(isAllowed(accessForRole('ACCOUNTING'))).toBe(false)
  })

  it.each([
    ['INVOICED', 'REPAIR', true],
    ['CANCELLED', 'REPAIR', true],
    ['COMPLETED', 'STOCK_PREP', true],
    ['COMPLETED', 'REPAIR', false],
    ['IN_PROGRESS', 'STOCK_PREP', false],
  ])('locks a %s order with purpose %s: %s', (status, purpose, locked) => {
    expect(isServiceAdvisorLocked({ status, purpose } as never)).toBe(locked)
  })

  it('hands over at most the number of orders the API takes', () => {
    const { isEnabled } = createBulkServiceAdvisorAction(((key: string) => key) as TFunction<'workshop'>)
    const orders = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `o${index}`, orderNo: `WO-${index}` }))

    expect(isEnabled(orders(MAX_BULK_SERVICE_ADVISOR_ORDERS))).toBe(true)
    expect(isEnabled(orders(MAX_BULK_SERVICE_ADVISOR_ORDERS + 1))).toBe(false)
  })
})
