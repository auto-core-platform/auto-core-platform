import { describe, expect, it } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { isSiteOptionalRoute } from './site-optional-route'

describe('isSiteOptionalRoute (AUT-3393)', () => {
  it.each(['/settings/sites', '/settings/team', '/settings/team/'])('keeps %s usable for owners and admins', (path) => {
    expect(isSiteOptionalRoute(path, accessForRole('OWNER'))).toBe(true)
    expect(isSiteOptionalRoute(path, accessForRole('ADMIN'))).toBe(true)
  })

  it.each(['TECH', 'SALES', 'ACCOUNTING'] as const)('keeps the site gate for role %s', (role) => {
    expect(isSiteOptionalRoute('/settings/team', accessForRole(role))).toBe(false)
  })

  it('keeps the site gate while the permissions are unknown', () => {
    expect(isSiteOptionalRoute('/settings/team', undefined)).toBe(false)
  })

  it.each(['/settings', '/settings/hours', '/workshop/orders'])('keeps the site gate on %s', (path) => {
    expect(isSiteOptionalRoute(path, accessForRole('ADMIN'))).toBe(false)
  })
})
