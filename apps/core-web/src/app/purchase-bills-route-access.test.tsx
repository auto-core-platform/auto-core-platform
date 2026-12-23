import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { RequirePermission } from '@/access/RequirePermission'
import { accessForRole } from '@/access/test-access'
import type { Access } from '@/access/access'
import { NAV_GROUPS } from '@/components/navigation/nav-config'

const mocks = vi.hoisted(() => ({ access: null as unknown as Access }))

vi.mock('@/access/use-access', () => ({
  useRetryAccess: () => vi.fn(),
  useAccess: () => mocks.access,
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

function renderGuarded(permission: 'purchase.invoice.read' | 'purchase.invoice.create') {
  render(
    <RequirePermission anyOf={[permission]}>
      <p>page</p>
    </RequirePermission>,
  )
}

describe('purchase bills route access (AUT-1521)', () => {
  it.each(['OWNER', 'ADMIN', 'SALES', 'DEMO', 'ACCOUNTING'] as const)('opens list and detail for %s', (role) => {
    mocks.access = accessForRole(role)
    renderGuarded('purchase.invoice.read')
    expect(screen.getByText('page')).toBeInTheDocument()
  })

  it('shows no-access on list and detail for TECH', () => {
    mocks.access = accessForRole('TECH')
    renderGuarded('purchase.invoice.read')
    expect(screen.queryByText('page')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('access.none')
  })

  it.each(['OWNER', 'ADMIN', 'SALES', 'ACCOUNTING'] as const)('opens the capture form for %s (AUT-3257)', (role) => {
    mocks.access = accessForRole(role)
    renderGuarded('purchase.invoice.create')
    expect(screen.getByText('page')).toBeInTheDocument()
  })

  it.each(['TECH', 'DEMO'] as const)('closes the capture form for %s', (role) => {
    mocks.access = accessForRole(role)
    renderGuarded('purchase.invoice.create')
    expect(screen.queryByText('page')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('access.none')
  })

  it('menu entry uses the same purchase.invoice.read check', () => {
    const item = NAV_GROUPS.flatMap((group) => group.items).find((entry) => entry.id === 'purchase-bills')
    expect(item?.isVisible?.({ access: accessForRole('TECH') } as never)).toBe(false)
    expect(item?.isVisible?.({ access: accessForRole('ACCOUNTING') } as never)).toBe(true)
  })
})
