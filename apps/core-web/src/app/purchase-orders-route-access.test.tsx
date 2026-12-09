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
    mocks.request('/api/purchase-orders')
  }, [])
  return <p>page</p>
}

describe('purchase orders route access (AUT-1554)', () => {
  it.each(['ACCOUNTING', 'TECH'] as const)('shows no-access for %s without any request', (role) => {
    mocks.request.mockClear()
    mocks.access = accessForRole(role)
    render(
      <RequirePermission anyOf={['purchase.order.read']}>
        <PageStub />
      </RequirePermission>,
    )
    expect(screen.queryByText('page')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('access.none')
    expect(mocks.request).not.toHaveBeenCalled()
  })

  it.each(['OWNER', 'SALES', 'DEMO'] as const)('renders the page for %s', (role) => {
    mocks.access = accessForRole(role)
    render(
      <RequirePermission anyOf={['purchase.order.read']}>
        <PageStub />
      </RequirePermission>,
    )
    expect(screen.getByText('page')).toBeInTheDocument()
  })

  it('menu entry uses the same purchase.order.read check', () => {
    const item = NAV_GROUPS.flatMap((group) => group.items).find((entry) => entry.id === 'purchase-orders')
    expect(item).toBeDefined()
    for (const role of ['ACCOUNTING', 'TECH'] as const) {
      expect(item?.isVisible?.({ access: accessForRole(role) } as never)).toBe(false)
    }
    expect(item?.isVisible?.({ access: accessForRole('DEMO') } as never)).toBe(true)
  })
})
