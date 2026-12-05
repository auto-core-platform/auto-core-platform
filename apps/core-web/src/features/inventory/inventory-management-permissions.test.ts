import { describe, expect, it } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { canManageInventoryItems } from './inventory-management-permissions'

describe('canManageInventoryItems', () => {
  it.each(['OWNER', 'ADMIN'] as const)('allows %s', (role) => {
    expect(canManageInventoryItems(accessForRole(role))).toBe(true)
  })

  it.each(['TECH', 'SALES', 'DEMO'] as const)('denies %s', (role) => {
    expect(canManageInventoryItems(accessForRole(role))).toBe(false)
  })

  it('denies a member without a role or a loaded answer', () => {
    expect(canManageInventoryItems(accessForRole(null))).toBe(false)
    expect(canManageInventoryItems(undefined)).toBe(false)
  })
})
