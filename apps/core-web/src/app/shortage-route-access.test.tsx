import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { RequirePermission } from '@/access/RequirePermission'
import { accessForRole } from '@/access/test-access'
import type { Access } from '@/access/access'

const mocks = vi.hoisted(() => ({ access: null as unknown as Access, request: vi.fn() }))

vi.mock('@/access/use-access', () => ({
  useRetryAccess: () => vi.fn(),
  useAccess: () => mocks.access,
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

function ShortageStub() {
  mocks.request('/api/parts-requisitions/shortages')
  return <p>shortage queue</p>
}

const renderRoute = () =>
  render(
    <RequirePermission anyOf={['parts.requisition.purchase']}>
      <ShortageStub />
    </RequirePermission>,
  )

describe('shortage queue route (AUT-1575)', () => {
  it.each(['TECH', 'ACCOUNTING', 'DEMO'] as const)('shows no access and never requests shortages for %s', (role) => {
    mocks.request.mockClear()
    mocks.access = accessForRole(role)
    renderRoute()
    expect(screen.queryByText('shortage queue')).not.toBeInTheDocument()
    expect(mocks.request).not.toHaveBeenCalled()
  })

  it.each(['OWNER', 'ADMIN', 'SALES'] as const)('opens the queue for %s', (role) => {
    mocks.access = accessForRole(role)
    renderRoute()
    expect(screen.getByText('shortage queue')).toBeInTheDocument()
  })
})
