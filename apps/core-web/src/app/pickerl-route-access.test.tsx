import * as React from 'react'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { RequirePermission } from '@/access/RequirePermission'
import { accessForRole } from '@/access/test-access'
import type { Access } from '@/access/access'

const mocks = vi.hoisted(() => ({ access: null as unknown as Access, pickerlRequest: vi.fn() }))

vi.mock('@/access/use-access', () => ({
  useRetryAccess: () => vi.fn(),
  useAccess: () => mocks.access,
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

function PickerlListStub() {
  React.useEffect(() => {
    mocks.pickerlRequest('/api/vehicles/pickerl-due')
  }, [])
  return <p>pickerl list</p>
}

function renderPickerlRoute() {
  return render(
    <RequirePermission anyOf={['vehicle.pickerl.read']}>
      <PickerlListStub />
    </RequirePermission>,
  )
}

describe('pickerl-due route (AUT-1805)', () => {
  it.each(['ACCOUNTING', 'TECH'] as const)('never requests the pickerl list for %s', (role) => {
    mocks.pickerlRequest.mockClear()
    mocks.access = accessForRole(role)
    renderPickerlRoute()
    expect(screen.queryByText('pickerl list')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('access.none')
    expect(mocks.pickerlRequest).not.toHaveBeenCalled()
  })

  it('still requests the pickerl list for SALES', () => {
    mocks.pickerlRequest.mockClear()
    mocks.access = accessForRole('SALES')
    renderPickerlRoute()
    expect(screen.getByText('pickerl list')).toBeInTheDocument()
    expect(mocks.pickerlRequest).toHaveBeenCalledTimes(1)
  })
})

describe('open-campaigns route (AUT-2363)', () => {
  function renderCampaignsRoute() {
    return render(
      <RequirePermission anyOf={['vehicle.notice.plan']}>
        <PickerlListStub />
      </RequirePermission>,
    )
  }

  it('never requests open campaigns for ACCOUNTING', () => {
    mocks.pickerlRequest.mockClear()
    mocks.access = accessForRole('ACCOUNTING')
    renderCampaignsRoute()
    expect(screen.getByRole('status')).toHaveTextContent('access.none')
    expect(mocks.pickerlRequest).not.toHaveBeenCalled()
  })

  it('still renders for SALES', () => {
    mocks.pickerlRequest.mockClear()
    mocks.access = accessForRole('SALES')
    renderCampaignsRoute()
    expect(screen.getByText('pickerl list')).toBeInTheDocument()
  })
})
