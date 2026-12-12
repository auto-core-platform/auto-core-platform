import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import deHr from '../../../../../locales/de/hr.json'
import { accessForRole } from '@/access/test-access'
import { registerGermanUiForTests } from '@/test/german-ui'
import HrEmployeesPage from './HrEmployeesPage'

registerGermanUiForTests()

afterEach(cleanup)

type EmployeeTableMockProps = {
  createOpen: boolean
  onCreateOpenChange: (open: boolean) => void
}

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))

vi.mock('@/components/hr/EmployeeTable', () => ({
  EmployeeTable: ({ createOpen, onCreateOpenChange }: EmployeeTableMockProps) => (
    <div
      data-testid='employee-table'
      data-create-open={String(createOpen)}
    >
      <button type='button' onClick={() => onCreateOpenChange(false)}>
        Close create dialog
      </button>
    </div>
  ),
}))

describe('HrEmployeesPage', () => {
  it('renders no duplicate heading or subtitle, only the create action and the table', () => {
    render(
      <MemoryRouter>
        <HrEmployeesPage />
      </MemoryRouter>,
    )

    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
    expect(screen.queryByText('Werkstattpersonal für Zuweisungen verwalten.')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: deHr.employees.createButton })).toBeInTheDocument()
    expect(screen.getByTestId('employee-table')).toBeInTheDocument()
  })

  it('controls the EmployeeTable create state from the page action', () => {
    render(
      <MemoryRouter>
        <HrEmployeesPage />
      </MemoryRouter>,
    )

    expect(screen.getByTestId('employee-table')).toHaveAttribute('data-create-open', 'false')

    fireEvent.click(screen.getByRole('button', { name: deHr.employees.createButton }))

    expect(screen.getByTestId('employee-table')).toHaveAttribute('data-create-open', 'true')
  })
})
