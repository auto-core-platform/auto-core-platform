import { beforeAll, describe, expect, it } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { grantableApiKeyScopeOptions, platformLockedApiKeyScopeOptions } from '@/api/api-keys'
import { eventTypeKey, toggleEventType, webhookState } from '@/components/settings/webhook-endpoint-form'
import { getNavigationSection, getSettingsSection } from '@/components/global-search/global-search-navigation'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { getVisibleTabs, getVisibleTabsForSession } from './settings-page-tabs'

type Role = 'OWNER' | 'ADMIN' | 'TECH' | 'SALES' | 'DEMO' | 'ACCOUNTING'
const NON_MANAGERS = ['TECH', 'SALES', 'DEMO', 'ACCOUNTING'] as const
const context = (role: Role) => ({ access: accessForRole(role), platformRole: null })

describe('webhooks settings visibility (AUT-1158)', () => {
  beforeAll(() => ensureNamespaceLoaded('settings'))

  it('keeps the webhooks tab for managers whether or not public_api_write is on, never for other members', () => {
    expect(getVisibleTabs(true)).toContain('webhooks')
    expect(getVisibleTabsForSession({ customFieldsEnabled: false }, accessForRole('ADMIN'), true)).toContain('webhooks')
    expect(getVisibleTabsForSession({}, accessForRole('OWNER'), true)).toContain('webhooks')
  })

  it.each(NON_MANAGERS)('never lists the webhooks tab for %s', (role) => {
    expect(getVisibleTabsForSession({}, accessForRole(role), false)).not.toContain('webhooks')
  })

  it('reaches the webhooks settings from Cmd+K only for managers', () => {
    const hrefsFor = (role: Role) =>
      getSettingsSection(context(role), getNavigationSection(context(role))).items.map((item) => item.href)

    expect(hrefsFor('ADMIN')).toContain('/settings/webhooks')
    expect(hrefsFor('OWNER')).toContain('/settings/webhooks')
  })

  it.each(NON_MANAGERS)('keeps the webhooks settings out of Cmd+K for %s', (role) => {
    const hrefs = getSettingsSection(context(role), getNavigationSection(context(role))).items.map((item) => item.href)
    expect(hrefs).not.toContain('/settings/webhooks')
  })
})

describe('grantable API key scopes (AUT-874 in the picker)', () => {
  it('offers no write scope while the flag is off', () => {
    const values = grantableApiKeyScopeOptions(false, accessForRole('ADMIN')).map((option) => option.value)
    expect(values).not.toContain('appointments:write')
    expect(values).toContain('customers:read')
  })

  it('lists the write scopes as platform-locked while the flag is off, none once it is on', () => {
    expect(platformLockedApiKeyScopeOptions(false).map((option) => option.value)).toEqual(['appointments:write'])
    expect(platformLockedApiKeyScopeOptions(true)).toEqual([])
  })

  it('offers a write scope the creator holds', () => {
    const values = grantableApiKeyScopeOptions(true, accessForRole('ADMIN')).map((option) => option.value)
    expect(values).toContain('appointments:write')
  })

  it('does not offer a write scope the creator lacks', () => {
    for (const role of ['TECH', 'ACCOUNTING'] as const) {
      const values = grantableApiKeyScopeOptions(true, accessForRole(role)).map((option) => option.value)
      expect(values).not.toContain('appointments:write')
    }
  })
})

describe('webhook endpoint helpers', () => {
  it('toggles event types; none selected means all events', () => {
    expect(toggleEventType([], 'a.b')).toEqual(['a.b'])
    expect(toggleEventType(['a.b', 'c.d'], 'a.b')).toEqual(['c.d'])
    expect(toggleEventType(['a.b'], 'a.b')).toEqual([])
  })

  it('builds locale keys without dots', () => {
    expect(eventTypeKey('workshop_order.ready.v1')).toBe('workshop_order_ready_v1')
  })

  it('derives the state', () => {
    expect(webhookState({ status: 'ACTIVE', enabled: true })).toBe('enabled')
    expect(webhookState({ status: 'ACTIVE', enabled: false })).toBe('disabled')
    expect(webhookState({ status: 'REVOKED', enabled: true })).toBe('revoked')
  })
})
