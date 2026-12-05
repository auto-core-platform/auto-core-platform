import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import { describe, expect, it } from 'vitest'
import { canSeeOnlineBookingTab, canSeeTyreSettingsTab, getVisibleTabs } from './settings-page-tabs'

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

describe('tyre storage settings tab visibility', () => {
  it.each([
    ['OWNER', true],
    ['ADMIN', true],
    ['SALES', true],
    ['TECH', false],
    ['DEMO', false],
    [null, false],
  ] as const)('role %s -> visible %s', (role, visible) => {
    expect(canSeeTyreSettingsTab(accessForRole(role))).toBe(visible)
  })

  it('lists the tab by the role flag, not by canManage', () => {
    expect(getVisibleTabs(false, false, false, true)).toContain('tyre-storage')
    expect(getVisibleTabs(true, false, false, false)).not.toContain('tyre-storage')
  })
})
