import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { useAccess } from '@/access/use-access'
import { useRevenueGroupAssignments } from './use-revenue-group-assignments'

vi.mock('@/access/use-access', () => ({ useAccess: vi.fn() }))
vi.mock('@/api/site-admin', () => ({
  useLegalEntities: () => ({ data: [{ id: 'le-1', is_active: true }] }),
  useAccountingProfiles: () => [{ data: undefined, isFetching: false }],
}))

describe('useRevenueGroupAssignments assign action (AUT-3473)', () => {
  it.each([
    ['ACCOUNTING', null],
    ['ADMIN', '/settings/finance?subtab=accounting-export&legalEntityId=le-1'],
  ] as const)('%s gets the assign path %s', (role, path) => {
    vi.mocked(useAccess).mockReturnValue(accessForRole(role))
    const { result } = renderHook(() => useRevenueGroupAssignments([]))
    expect(result.current.assignPath).toBe(path)
  })
})
