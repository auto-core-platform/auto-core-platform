import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import { describe, expect, it } from 'vitest'
import { canReadTab, canSeeOnlineBookingTab, canSeeTyreSettingsTab, getVisibleTabs, getVisibleTabsForSession, isRestrictedSection, isTabReadOnly } from './settings-page-tabs'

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

describe('read and write permission of workshop settings tabs (AUT-2142)', () => {
  const GATED = ['brands', 'employees', 'bays', 'hours', 'labor', 'locations'] as const

  it('ACCOUNTING sees none of the gated tabs', () => {
    const visible = getVisibleTabsForSession({}, accessForRole('ACCOUNTING'), false)
    for (const tab of GATED) expect(visible).not.toContain(tab)
  })

  it('SALES sees all gated tabs; ADMIN too', () => {
    for (const role of ['SALES', 'ADMIN'] as const) {
      const visible = getVisibleTabsForSession({}, accessForRole(role), role === 'ADMIN')
      for (const tab of GATED) expect(visible).toContain(tab)
    }
  })

  it('TECH has no read permission for the gated tabs', () => {
    for (const tab of GATED) expect(canReadTab(accessForRole('TECH'), tab)).toBe(false)
  })

  it('SALES holds no write permission for opening hours, ADMIN does', () => {
    expect(isTabReadOnly(accessForRole('SALES'), 'hours')).toBe(true)
    expect(isTabReadOnly(accessForRole('ADMIN'), 'hours')).toBe(false)
    expect(isTabReadOnly(accessForRole('SALES'), 'brands')).toBe(false)
  })

  it.each(['labor', 'online-booking', 'tyre-storage'] as const)('AUT-3453: %s is read-only for SALES and writable for OWNER and ADMIN', (tab) => {
    expect(canReadTab(accessForRole('SALES'), tab)).toBe(true)
    expect(isTabReadOnly(accessForRole('SALES'), tab)).toBe(true)
    for (const role of ['OWNER', 'ADMIN'] as const) expect(isTabReadOnly(accessForRole(role), tab)).toBe(false)
  })

  it('tabs without a permission mapping stay readable and writable', () => {
    expect(canReadTab(accessForRole('ACCOUNTING'), 'finance')).toBe(true)
    expect(isTabReadOnly(accessForRole('ACCOUNTING'), 'finance')).toBe(false)
  })
})

describe('voice translation tab permission (AUT-2189)', () => {
  it('SALES and ACCOUNTING get no tab and no read access, OWNER and ADMIN do', () => {
    for (const role of ['SALES', 'ACCOUNTING'] as const) {
      expect(getVisibleTabsForSession({}, accessForRole(role), false)).not.toContain('voice-translation')
      expect(canReadTab(accessForRole(role), 'voice-translation')).toBe(false)
    }
    for (const role of ['OWNER', 'ADMIN'] as const) {
      expect(getVisibleTabsForSession({}, accessForRole(role), true)).toContain('voice-translation')
    }
  })
})

describe('assistant rules tab visibility (AUT-2804)', () => {
  it.each<[FixtureRole, boolean]>([['OWNER', true], ['ADMIN', true], ['SALES', false], ['TECH', false]])('%s sees the tab: %s', (role, visible) => {
    const tabs = getVisibleTabsForSession(undefined, accessForRole(role), role === 'OWNER' || role === 'ADMIN')

    expect(tabs.includes('assistant')).toBe(visible)
  })
})

describe('cash registers tab permission (AUT-4500)', () => {
  it.each(['OWNER', 'ADMIN', 'ACCOUNTING'] as const)('%s gets the tab, for the data export', (role) => {
    expect(getVisibleTabsForSession({}, accessForRole(role), role !== 'ACCOUNTING')).toContain('cash-registers')
    expect(isRestrictedSection('cash-registers', accessForRole(role), role !== 'ACCOUNTING')).toBe(false)
  })

  it.each(['SALES', 'TECH', 'DEMO'] as const)('%s gets no tab and no deep link', (role) => {
    expect(getVisibleTabsForSession({}, accessForRole(role), false)).not.toContain('cash-registers')
    expect(isRestrictedSection('cash-registers', accessForRole(role), false)).toBe(true)
  })
})
