import { beforeAll, describe, expect, it } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { grantableApiKeyScopeOptions } from '@/api/api-keys'
import { eventTypeKey, toggleEventType, webhookState } from '@/components/settings/webhook-endpoint-form'
import { getNavigationSection, getSettingsSection } from '@/components/global-search/global-search-navigation'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { getVisibleTabs, getVisibleTabsForSession } from './settings-page-tabs'

const ROLES = ['OWNER', 'ADMIN', 'TECH', 'SALES', 'DEMO', 'ACCOUNTING'] as const
const context = (role: (typeof ROLES)[number]) => ({ access: accessForRole(role), platformRole: null })

describe('webhooks settings visibility (AUT-1158)', () => {
  beforeAll(() => ensureNamespaceLoaded('settings'))

  it('hides the webhooks tab while public_api_write is off', () => {
    expect(getVisibleTabs(true, false, false, true, false)).not.toContain('webhooks')
    expect(getVisibleTabsForSession({ publicApiWriteEnabled: false }, accessForRole('ADMIN'), true)).not.toContain('webhooks')
  })

  it('shows the webhooks tab to managers once the flag is on, never to other members', () => {
    expect(getVisibleTabsForSession({ publicApiWriteEnabled: true }, accessForRole('ADMIN'), true)).toContain('webhooks')
    expect(getVisibleTabsForSession({ publicApiWriteEnabled: true }, accessForRole('TECH'), false)).not.toContain('webhooks')
    expect(getVisibleTabsForSession({ publicApiWriteEnabled: true }, accessForRole('SALES'), false)).not.toContain('webhooks')
  })

  it('reaches the webhooks settings from Cmd+K only for managers with the flag on', () => {
    const hrefsFor = (role: (typeof ROLES)[number], flag: boolean) =>
      getSettingsSection(context(role), getNavigationSection(context(role)), false, false, flag).items.map((item) => item.href)

    for (const role of ROLES) {
      expect(hrefsFor(role, false)).not.toContain('/settings/webhooks')
    }
    expect(hrefsFor('ADMIN', true)).toContain('/settings/webhooks')
    expect(hrefsFor('OWNER', true)).toContain('/settings/webhooks')
    expect(hrefsFor('TECH', true)).not.toContain('/settings/webhooks')
    expect(hrefsFor('SALES', true)).not.toContain('/settings/webhooks')
  })
})

describe('grantable API key scopes (AUT-874 in the picker)', () => {
  it('offers no write scope while the flag is off', () => {
    const values = grantableApiKeyScopeOptions(false, accessForRole('ADMIN')).map((option) => option.value)
    expect(values).not.toContain('appointments:write')
    expect(values).toContain('customers:read')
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
