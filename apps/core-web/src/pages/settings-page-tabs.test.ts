import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import { describe, expect, it } from 'vitest'
import { canSeeOnlineBookingTab, getVisibleTabs } from './settings-page-tabs'

describe('online booking settings tab visibility', () => {
  it.each<[FixtureRole | null, boolean, boolean]>([
    ['OWNER', false, true],
    ['ADMIN', false, true],
    ['SALES', false, false],
    ['SALES', true, true],
    ['TECH', true, false],
    ['DEMO', true, false],
    [null, true, false],
  ])('role %s with flag %s -> visible %s', (role, enabled, visible) => {
    expect(canSeeOnlineBookingTab(accessForRole(role), enabled)).toBe(visible)
  })

  it('lists the tab only when asked to', () => {
    expect(getVisibleTabs(true)).not.toContain('online-booking')
    expect(getVisibleTabs(true, false, true)).toContain('online-booking')
    expect(getVisibleTabs(false, false, true)).toContain('online-booking')
  })
})
