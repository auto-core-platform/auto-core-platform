import { describe, expect, it } from 'vitest'
import { billingBlock, cancelBlock, hasStatusMenu, offersBilling } from './order-status-menu'

const task = (status: string, lineItems: { type: string; partExecutionStatus: string }[] = []) => ({ status, lineItems })

describe('cancelBlock', () => {
  it('allows scheduled and checked-in orders without started work', () => {
    expect(cancelBlock({ status: 'SCHEDULED', tasks: [task('NOT_STARTED')] })).toBeNull()
    expect(cancelBlock({ status: 'INTAKE', tasks: [] })).toBeNull()
  })

  it('blocks started work, invoiced orders and stock preparation', () => {
    expect(cancelBlock({ status: 'IN_PROGRESS' })).toBe('WORK_STARTED')
    expect(cancelBlock({ status: 'COMPLETED' })).toBe('WORK_STARTED')
    expect(cancelBlock({ status: 'INTAKE', tasks: [task('IN_PROGRESS')] })).toBe('WORK_STARTED')
    expect(cancelBlock({ status: 'INVOICED' })).toBe('INVOICED')
    expect(cancelBlock({ status: 'SCHEDULED', purpose: 'STOCK_PREP' })).toBe('STOCK_PREP')
  })
})

describe('billingBlock', () => {
  it('is free when the order is completed or every task is done', () => {
    expect(billingBlock({ status: 'COMPLETED' })).toBeNull()
    expect(billingBlock({ status: 'IN_PROGRESS', tasks: [task('DONE')] })).toBeNull()
  })

  it('names the open work, missing tasks and open parts', () => {
    expect(billingBlock({ status: 'IN_PROGRESS', tasks: [] })).toBe('NO_TASKS')
    expect(billingBlock({ status: 'IN_PROGRESS', tasks: [task('DONE'), task('IN_PROGRESS')] })).toBe('TASKS_OPEN')
    expect(
      billingBlock({ status: 'IN_PROGRESS', tasks: [task('IN_PROGRESS', [{ type: 'PART', partExecutionStatus: 'REQUESTED' }])] }),
    ).toBe('PARTS_OPEN')
  })
})

describe('menu offers', () => {
  it('offers billing only for open orders and no menu for cancelled ones', () => {
    expect(offersBilling('INTAKE')).toBe(true)
    expect(offersBilling('INVOICED')).toBe(false)
    expect(offersBilling('CANCELLED')).toBe(false)
    expect(hasStatusMenu('CANCELLED')).toBe(false)
    expect(hasStatusMenu('INVOICED')).toBe(true)
  })
})
