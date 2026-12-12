import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import deHr from '../../../../../locales/de/hr.json'
import deSettings from '../../../../../locales/de/settings.json'
import { EmployeeSettingsTab } from './EmployeeSettingsTab'

vi.mock('@/access/use-access', () => ({
  useAccess: vi.fn(() => accessForRole('ADMIN')),
}))

async function renderAs(role: Parameters<typeof accessForRole>[0]) {
  const { useAccess } = await import('@/access/use-access')
  vi.mocked(useAccess).mockReturnValue(accessForRole(role))
  render(
    <MemoryRouter>
      <EmployeeSettingsTab />
    </MemoryRouter>,
  )
}

describe('EmployeeSettingsTab (AUT-1412)', () => {
  it.each(['SALES', 'ADMIN'] as const)('%s links to /hr/employees and renders no second table', async (role) => {
    await renderAs(role)
    expect(screen.getByRole('link', { name: deSettings.employees.openHr })).toHaveAttribute('href', '/hr/employees')
    expect(screen.getByText(deSettings.employees.movedHint)).toBeInTheDocument()
    expect(screen.queryByTestId('employee-table')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deHr.employees.createButton })).not.toBeInTheDocument()
  })

  it.each(['ACCOUNTING'] as const)('%s (no employee.read) gets a hint but no link', async (role) => {
    await renderAs(role)
    expect(screen.queryByRole('link', { name: deSettings.employees.openHr })).not.toBeInTheDocument()
    expect(screen.getByText(deSettings.employees.movedHintNoAccess)).toBeInTheDocument()
  })

  it('renders no heading of its own and offers a 44px link target (AUT-1165, AUT-1412)', async () => {
    await renderAs('ADMIN')
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: deSettings.employees.openHr })).toHaveClass('min-h-11')
  })
})
