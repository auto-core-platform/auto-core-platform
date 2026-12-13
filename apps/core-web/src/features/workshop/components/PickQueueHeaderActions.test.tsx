import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { PickQueueHeaderActions } from './PickQueueHeaderActions'

const mocks = vi.hoisted(() => ({ role: 'OWNER' as string, requests: [] as unknown[] }))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role as FixtureRole) }))
vi.mock('@/api/workshop-part-requests', () => ({
  useWorkshopPartRequests: (enabled: boolean) => ({ data: enabled ? mocks.requests : [] }),
}))

function renderActions() {
  return render(
    <MemoryRouter>
      <PickQueueHeaderActions />
    </MemoryRouter>,
  )
}

describe('PickQueueHeaderActions (AUT-2056)', () => {
  beforeEach(() => {
    mocks.role = 'OWNER'
    mocks.requests = [{ lineItemId: 'l1' }, { lineItemId: 'l2' }]
  })

  it('shows the parts-staff actions and never the intake or order list buttons', () => {
    renderActions()
    expect(screen.getByRole('button', { name: /2 (offene Anforderungen|open requests)/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Fehlteile|Shortages/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Behälter|Containers/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Annahme|Intake/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Werkstattaufträge|Workshop Orders/ })).not.toBeInTheDocument()
  })

  it('hides the requests action when there are no open requests (empty state)', () => {
    mocks.requests = []
    renderActions()
    expect(screen.queryByRole('button', { name: /Anforderungen|requests/ })).not.toBeInTheDocument()
  })

  it.each(['TECH', 'ACCOUNTING'] as const)('shows no purchasing or request actions for %s', (role) => {
    mocks.role = role
    renderActions()
    expect(screen.queryByRole('button', { name: /Fehlteile|Shortages/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Anforderungen|requests/ })).not.toBeInTheDocument()
  })
})
