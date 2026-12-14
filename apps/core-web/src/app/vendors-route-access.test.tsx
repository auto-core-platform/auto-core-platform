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

function renderGuarded() {
  render(
    <RequirePermission anyOf={['vendor.read']}>
      <p>page</p>
    </RequirePermission>,
  )
}

describe('vendors route access (AUT-1826)', () => {
  it.each(['OWNER', 'ADMIN', 'SALES', 'DEMO', 'ACCOUNTING'] as const)('opens list and detail for %s', (role) => {
    mocks.access = accessForRole(role)
    renderGuarded()
    expect(screen.getByText('page')).toBeInTheDocument()
  })

  it('shows no-access on list and detail for TECH', () => {
    mocks.access = accessForRole('TECH')
    renderGuarded()
    expect(screen.queryByText('page')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('access.none')
  })

  it('menu entry follows vendor.read', () => {
    const item = NAV_GROUPS.flatMap((group) => group.items).find((entry) => entry.id === 'vendors')
    expect(item?.isVisible?.({ access: accessForRole('ACCOUNTING') } as never)).toBe(true)
    expect(item?.isVisible?.({ access: accessForRole('TECH') } as never)).toBe(false)
  })
})
