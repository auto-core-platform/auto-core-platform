import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import { registerGermanUiForTests } from '@/test/german-ui'
import { useServiceAdvisorOptions } from './use-service-advisor-options'

registerGermanUiForTests()

const auth = vi.hoisted(() => ({ role: 'SALES' as FixtureRole }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(auth.role) }))
vi.mock('@/api/employees', () => ({
  // Like the real hook: a request that is not enabled has no data.
  useEmployees: ({ enabled }: { enabled: boolean }) => ({
    data: enabled
      ? {
          data: [
            { id: 'e1', name: 'Bernd Lager', role: 'PARTS', isActive: true },
            { id: 'e2', name: 'Zoe Annahme', role: 'SERVICE_ADVISOR', isActive: true },
            { id: 'e3', name: 'Karl Frueher', role: 'SERVICE_ADVISOR', isActive: false },
          ],
        }
      : undefined,
  }),
}))

beforeEach(() => {
  auth.role = 'SALES'
})

const labels = () => renderHook(() => useServiceAdvisorOptions()).result.current.options.map(({ value, label }) => [value, label])

describe('useServiceAdvisorOptions (AUT-4906)', () => {
  it('lists mine, without, the advisors, the others and marked former employees', () => {
    expect(labels()).toEqual([
      ['me', 'Meine'],
      ['none', 'Ohne Berater'],
      ['e2', 'Zoe Annahme'],
      ['e1', 'Bernd Lager'],
      ['e3', 'Karl Frueher (inaktiv)'],
    ])
  })

  it('offers mine and without to a member who may not read employees', () => {
    auth.role = 'ACCOUNTING'
    expect(labels()).toEqual([
      ['me', 'Meine'],
      ['none', 'Ohne Berater'],
    ])
  })
})
