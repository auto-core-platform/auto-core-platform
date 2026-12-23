import * as React from 'react'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { RequirePermission } from '@/access/RequirePermission'
import { accessForRole } from '@/access/test-access'
import type { Access } from '@/access/access'
import { NAV_GROUPS } from '@/components/navigation/nav-config'

const mocks = vi.hoisted(() => ({ access: null as unknown as Access, request: vi.fn() }))

vi.mock('@/access/use-access', () => ({
  useRetryAccess: () => vi.fn(),
  useAccess: () => mocks.access,
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

function PageStub() {
  React.useEffect(() => {
    mocks.request('/api/employees')
  }, [])
  return <p>page</p>
}

describe('hr employees route (AUT-1390)', () => {
  it.each(['ACCOUNTING', 'TECH'] as const)('shows no-access for %s without any request', (role) => {
    mocks.request.mockClear()
    mocks.access = accessForRole(role)
    render(
      <RequirePermission anyOf={['employee.read']}>
        <PageStub />
      </RequirePermission>,
    )
    expect(screen.queryByText('page')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('access.none')
    expect(mocks.request).not.toHaveBeenCalled()
  })

  it.each(['SALES', 'ADMIN', 'DEMO'] as const)('renders the page for %s', (role) => {
    mocks.access = accessForRole(role)
    render(
      <RequirePermission anyOf={['employee.read']}>
        <PageStub />
      </RequirePermission>,
    )
    expect(screen.getByText('page')).toBeInTheDocument()
  })

  it('menu entry opens the employee list only for roles that may read it', () => {
    const item = NAV_GROUPS.flatMap((group) => group.items).find((entry) => entry.id === 'hr')
    const context = (role: 'ACCOUNTING' | 'TECH' | 'SALES') => ({ access: accessForRole(role), platformRole: null })
    expect(item?.isVisible(context('TECH'))).toBe(false)
    expect(item?.isVisible(context('SALES'))).toBe(true)
    expect(item?.resolveTo?.(context('SALES'))).toBe('/hr/employees')
    // AUT-3018: ACCOUNTING reaches the month report, never the employee list.
    expect(item?.isVisible(context('ACCOUNTING'))).toBe(true)
    expect(item?.resolveTo?.(context('ACCOUNTING'))).toBe('/hr/clock?view=month')
  })
})
