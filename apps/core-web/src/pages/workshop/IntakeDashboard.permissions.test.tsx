import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { IntakeDashboard } from './IntakeDashboard'

const mocks = vi.hoisted(() => ({ role: 'SALES' as string }))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role as FixtureRole) }))
vi.mock('./use-intake-dashboard-prefill', () => ({ useIntakeDashboardPrefill: () => undefined }))
vi.mock('@/api/workshop', () => ({
  useWorkshopSearch: () => ({
    isLoading: false,
    data: { data: { vehicles: [], customers: [] } },
  }),
}))
vi.mock('@/components/workshop/QuickRegisterDialog', () => ({ QuickRegisterDialog: () => null }))
vi.mock('@/components/workshop/StartServiceDialog', () => ({ StartServiceDialog: () => null }))

describe('IntakeDashboard permissions (AUT-1959)', () => {
  beforeEach(() => {
    mocks.role = 'SALES'
  })

  it.each(['SALES', 'ADMIN'])('shows the create actions for %s in the empty state', (role) => {
    mocks.role = role
    render(<IntakeDashboard />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'zzzz' } })
    expect(screen.getByRole('button', { name: /intakeDashboard.quickRegister|Schnellanlage|Quick register/ })).toBeInTheDocument()
  })

  it('hides every create action for ACCOUNTING', () => {
    mocks.role = 'ACCOUNTING'
    render(<IntakeDashboard />)
    expect(screen.queryByRole('button', { name: /intakeDashboard.quickRegister|Schnellanlage|Quick register/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /registerNew/ })).toBeNull()
  })
})
