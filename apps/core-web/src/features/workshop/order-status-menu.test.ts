import { describe, expect, it } from 'vitest'
import { cancelBlock, hasStatusMenu } from './order-status-menu'

const task = (status: string) => ({ status })

describe('cancelBlock', () => {
  it('allows scheduled and checked-in orders without started work', () => {
    expect(cancelBlock({ status: 'SCHEDULED', tasks: [task('NOT_STARTED')] })).toBeNull()
    expect(cancelBlock({ status: 'INTAKE', tasks: [] })).toBeNull()
  })

  it('blocks started work, invoiced orders and stock preparation', () => {
    expect(cancelBlock({ status: 'IN_PROGRESS' })).toBe('WORK_STARTED_ABORT')
    expect(cancelBlock({ status: 'COMPLETED' })).toBe('WORK_STARTED')
    expect(cancelBlock({ status: 'INTAKE', tasks: [task('IN_PROGRESS')] })).toBe('WORK_STARTED_ABORT')
    expect(cancelBlock({ status: 'INVOICED' })).toBe('INVOICED')
    expect(cancelBlock({ status: 'SCHEDULED', purpose: 'STOCK_PREP' })).toBe('STOCK_PREP')
  })
})

describe('menu offers', () => {
  it('offers no menu for cancelled orders', () => {
    expect(hasStatusMenu('CANCELLED')).toBe(false)
    expect(hasStatusMenu('INVOICED')).toBe(true)
  })
})
