import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Employee } from '@/api/employees'
import { useEmployeeOpenOrders, useEmployees } from '@/api/employees'
import deHr from '../../../../../locales/de/hr.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { EmployeeDeactivateDialog } from './EmployeeDeactivateDialog'

registerGermanUiForTests()

vi.mock('@/api/employees', () => ({
  useEmployeeOpenOrders: vi.fn(),
  useEmployees: vi.fn(),
}))

const employee = {
  id: 'e1',
  name: 'Lukas Hofer',
  role: 'MECHANIC',
  isActive: true,
} as Employee
const other = {
  id: 'e2',
  name: 'Mia Mechanikerin',
  role: 'MECHANIC',
  isActive: true,
} as Employee

function mockQueries(openOrders: unknown) {
  vi.mocked(useEmployeeOpenOrders).mockReturnValue(
    openOrders as ReturnType<typeof useEmployeeOpenOrders>,
  )
  vi.mocked(useEmployees).mockReturnValue({
    data: { data: [employee, other] },
  } as ReturnType<typeof useEmployees>)
}

function renderDialog() {
  const onConfirm = vi.fn()
  const onCancel = vi.fn()
  render(
    <EmployeeDeactivateDialog
      employee={employee}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />,
  )
  return { onConfirm, onCancel }
}

const confirmButton = () =>
  screen.getByRole('button', { name: deHr.employees.deactivateDialog.confirm })

describe('EmployeeDeactivateDialog', () => {
  afterEach(cleanup)

  it('lists the open orders and defaults to removing the assignment', () => {
    mockQueries({
      isLoading: false,
      isError: false,
      data: {
        count: 2,
        orders: [
          { id: 'o1', orderNumber: 'A-1', status: 'IN_PROGRESS' },
          { id: 'o2', orderNumber: 'A-2', status: 'SCHEDULED' },
        ],
      },
    })
    const { onConfirm } = renderDialog()

    expect(screen.getByText('2 offene Aufträge')).toBeInTheDocument()
    expect(screen.getByText('A-1')).toBeInTheDocument()
    expect(
      screen.getByText(deHr.employees.deactivateDialog.status.IN_PROGRESS),
    ).toBeInTheDocument()
    fireEvent.click(confirmButton())
    expect(onConfirm).toHaveBeenCalledWith('e1', null)
  })

  it('confirms without reassignment when there are no open orders (empty state)', () => {
    mockQueries({
      isLoading: false,
      isError: false,
      data: { count: 0, orders: [] },
    })
    const { onConfirm } = renderDialog()

    expect(
      screen.getByText(deHr.employees.deactivateDialog.noOpenOrders),
    ).toBeInTheDocument()
    expect(
      screen.queryByTestId('employee-deactivate-orders'),
    ).not.toBeInTheDocument()
    fireEvent.click(confirmButton())
    expect(onConfirm).toHaveBeenCalledWith('e1', undefined)
  })

  it('blocks confirming and shows an error when the orders cannot be loaded', () => {
    mockQueries({ isLoading: false, isError: true, data: undefined })
    renderDialog()

    expect(
      screen.getByText(deHr.employees.deactivateDialog.loadFailed),
    ).toBeInTheDocument()
    expect(confirmButton()).toBeDisabled()
  })

  it('blocks confirming while loading and cancels without confirming', () => {
    mockQueries({ isLoading: true, isError: false, data: undefined })
    const { onCancel, onConfirm } = renderDialog()

    expect(confirmButton()).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('pre-selects login lock for linked account and allows unchecking', () => {
    mockQueries({ isLoading: false, isError: false, data: { count: 0, orders: [] } })
    const onConfirm = vi.fn()
    render(
      <EmployeeDeactivateDialog
        employee={{ ...employee, userId: 'u-sales', userEmail: 'sales@firma.at', loginActive: true }}
        loginAccess={{ canManageMembers: true, currentUserEmail: 'owner@firma.at', currentUserRole: 'OWNER' }}
        onCancel={vi.fn()}
        onConfirm={onConfirm}
      />,
    )

    const checkbox = screen.getByRole('checkbox', { name: /sales@firma\.at/ })
    expect(checkbox).toBeChecked()
    fireEvent.click(checkbox)
    expect(checkbox).not.toBeChecked()
    fireEvent.click(confirmButton())
    expect(onConfirm).toHaveBeenCalledWith('e1', undefined, false)
  })

  it('shows admin-only hint without checkbox when caller cannot manage team members', () => {
    mockQueries({ isLoading: false, isError: false, data: { count: 0, orders: [] } })
    const onConfirm = vi.fn()
    render(
      <EmployeeDeactivateDialog
        employee={{ ...employee, userId: 'u-sales', userEmail: 'sales@firma.at', loginActive: true }}
        loginAccess={{ canManageMembers: false, currentUserEmail: 'sales2@firma.at', currentUserRole: 'SALES' }}
        onCancel={vi.fn()}
        onConfirm={onConfirm}
      />,
    )

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.getByTestId('employee-deactivate-login-hint')).toHaveTextContent('sales@firma.at')
    fireEvent.click(confirmButton())
    expect(onConfirm).toHaveBeenCalledWith('e1', undefined)
  })

  it('blocks locking own account and last admin account', () => {
    mockQueries({ isLoading: false, isError: false, data: { count: 0, orders: [] } })
    render(
      <EmployeeDeactivateDialog
        employee={{ ...employee, userId: 'u-owner', userEmail: 'owner@firma.at', loginActive: true }}
        loginAccess={{ canManageMembers: true, currentUserEmail: 'owner@firma.at', currentUserRole: 'OWNER' }}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    )
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.getByTestId('employee-deactivate-login-blocked')).toHaveTextContent('Eigenes Konto')

    cleanup()
    render(
      <EmployeeDeactivateDialog
        employee={{ ...employee, userId: 'u-admin', userEmail: 'admin@firma.at', loginActive: true }}
        loginAccess={{
          canManageMembers: true,
          currentUserEmail: 'owner@firma.at',
          currentUserRole: 'OWNER',
          members: [
            { id: 'm1', tenantId: 't1', userId: 'u-admin', email: 'admin@firma.at', role: 'ADMIN', isActive: true } as never,
          ],
        }}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    )
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.getByTestId('employee-deactivate-login-blocked')).toHaveTextContent('Letzter Admin')
  })

  it('AUT-3026: offers mechanics from every page and narrows them by name', () => {
    mockQueries({
      isLoading: false,
      isError: false,
      data: { count: 1, orders: [{ id: 'o1', orderNumber: 'A-1', status: 'SCHEDULED' }] },
    })
    const { onConfirm } = renderDialog()

    expect(useEmployees).toHaveBeenCalledWith(expect.objectContaining({ role: 'MECHANIC', fetchAll: true }))
    const search = screen.getByRole('searchbox', { name: 'Name suchen' })
    fireEvent.change(search, { target: { value: 'nobody' } })
    expect(screen.getByRole('status')).toHaveTextContent('Keine Treffer')

    fireEvent.change(search, { target: { value: 'mia' } })
    fireEvent.keyDown(search, { key: 'Enter' })
    fireEvent.click(confirmButton())
    expect(onConfirm).toHaveBeenCalledWith('e1', 'e2')
  })

  it('AUT-3050: asks for the handover on a role change and leaves the login alone', () => {
    mockQueries({
      isLoading: false,
      isError: false,
      data: { count: 1, orders: [{ id: 'o1', orderNumber: 'A-1', status: 'IN_PROGRESS' }] },
    })
    const onConfirm = vi.fn()
    render(
      <EmployeeDeactivateDialog
        roleChange
        employee={{ ...employee, userId: 'u-sales', userEmail: 'sales@firma.at', loginActive: true }}
        onCancel={vi.fn()}
        onConfirm={onConfirm}
      />,
    )

    expect(screen.getByRole('alertdialog')).toHaveTextContent('Lukas Hofer: Rolle ändern?')
    expect(screen.getByText('A-1')).toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deHr.employees.roleChangeDialog.confirm }))
    expect(onConfirm).toHaveBeenCalledWith('e1', null)
  })
})
