import { describe, expect, it } from 'vitest'
import { canSeeOnlineBookingTab, getVisibleTabs } from './settings-page-tabs'

describe('online booking settings tab visibility', () => {
  it.each([
    ['OWNER', false, true],
    ['ADMIN', false, true],
    ['SALES', false, false],
    ['SALES', true, true],
    ['TECH', true, false],
    ['DEMO', true, false],
    [undefined, true, false],
  ])('role %s with flag %s -> visible %s', (role, enabled, visible) => {
    expect(canSeeOnlineBookingTab(role, enabled)).toBe(visible)
  })

  it('lists the tab only when asked to', () => {
    expect(getVisibleTabs(true)).not.toContain('online-booking')
    expect(getVisibleTabs(true, false, true)).toContain('online-booking')
    expect(getVisibleTabs(false, false, true)).toContain('online-booking')
  })
})

describe('tyre storage settings tab visibility', () => {
  it('is offered to managers and hidden from other roles', () => {
    expect(getVisibleTabs(true)).toContain('tyre-storage')
    expect(getVisibleTabs(false)).not.toContain('tyre-storage')
  })
})
