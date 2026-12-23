import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Employee } from '@/api/employees'
import deHr from '../../../../../locales/de/hr.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { EmployeeActivateDialog } from './EmployeeActivateDialog'

registerGermanUiForTests()

const employee = {
  id: 'e1',
  name: 'Laura Verkauf',
  role: 'SALES',
  isActive: false,
  userId: 'u-sales',
  userEmail: 'sales@firma.at',
  loginActive: false,
} as Employee

describe('EmployeeActivateDialog', () => {
  afterEach(cleanup)

  it('pre-selects unlock option for admins and passes unlockLogin on confirm', () => {
    const onConfirm = vi.fn()
    render(
      <EmployeeActivateDialog
        employee={employee}
        canManageMembers={true}
        onCancel={vi.fn()}
        onConfirm={onConfirm}
      />,
    )

    const checkbox = screen.getByRole('checkbox', { name: /sales@firma\.at/ })
    expect(checkbox).toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: deHr.employees.activateDialog.confirm }))
    expect(onConfirm).toHaveBeenCalledWith('e1', true)
  })

  it('shows admin-only hint without checkbox when caller cannot manage members', () => {
    const onConfirm = vi.fn()
    render(
      <EmployeeActivateDialog
        employee={employee}
        canManageMembers={false}
        onCancel={vi.fn()}
        onConfirm={onConfirm}
      />,
    )

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.getByTestId('employee-activate-login-hint')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deHr.employees.activateDialog.confirm }))
    expect(onConfirm).toHaveBeenCalledWith('e1')
  })
})
