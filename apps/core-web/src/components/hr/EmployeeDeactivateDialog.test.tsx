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
  plannable: true,
  isActive: true,
} as Employee
const other = {
  id: 'e2',
  name: 'Mia Mechanikerin',
  role: 'MECHANIC',
  plannable: true,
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

  it('AUT-3066: offers only plannable employees as handover target', () => {
    mockQueries({
      isLoading: false,
      isError: false,
      data: { count: 1, orders: [{ id: 'o1', orderNumber: 'A-1', status: 'SCHEDULED' }] },
    })
    vi.mocked(useEmployees).mockReturnValue({
      data: {
        data: [
          employee,
          { ...other, name: 'Lena Lehrling', role: 'APPRENTICE' },
          { ...other, id: 'e3', name: 'Berta Büro', role: 'ACCOUNTING', plannable: false },
        ],
      },
    } as ReturnType<typeof useEmployees>)
    renderDialog()

    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' })

    expect(screen.getByRole('option', { name: 'Lena Lehrling' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Berta Büro' })).not.toBeInTheDocument()
  })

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

    expect(useEmployees).toHaveBeenCalledWith(expect.objectContaining({ fetchAll: true }))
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

  it('AUT-3066: opens with its own title when only "plannable" is switched off', () => {
    mockQueries({
      isLoading: false,
      isError: false,
      data: { count: 1, orders: [{ id: 'o1', orderNumber: 'A-1', status: 'SCHEDULED' }] },
    })
    const onConfirm = vi.fn()
    render(<EmployeeDeactivateDialog roleChange unplanOnly employee={employee} onCancel={vi.fn()} onConfirm={onConfirm} />)

    expect(screen.getByRole('alertdialog')).toHaveTextContent('Lukas Hofer: Aus der Planung nehmen?')
    fireEvent.click(screen.getByRole('button', { name: deHr.employees.unplanDialog.confirm }))
    expect(onConfirm).toHaveBeenCalledWith('e1', null)
  })

  const twoSites = {
    isLoading: false,
    isError: false,
    data: {
      count: 2,
      orders: [
        { id: 'o1', orderNumber: 'A-1', status: 'SCHEDULED', siteId: 'wien' },
        { id: 'o2', orderNumber: 'A-2', status: 'INTAKE', siteId: 'graz' },
      ],
      sites: [
        { siteId: 'graz', name: 'Graz', mechanicIds: ['g'] },
        { siteId: 'wien', name: 'Wien', mechanicIds: ['e2'] },
      ],
    },
  }
  const mechanics = [employee, other, { ...other, id: 'g', name: 'Stefan Wallner' }]
  const optionNames = (combobox: HTMLElement) => {
    fireEvent.keyDown(combobox, { key: 'Enter' })
    const names = screen.getAllByRole('option').map((option) => option.textContent)
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' })
    return names
  }

  it('AUT-3044: offers only mechanics of the site of the orders', () => {
    mockQueries({
      ...twoSites,
      data: { count: 1, orders: [twoSites.data.orders[0]], sites: [twoSites.data.sites[1]] },
    })
    vi.mocked(useEmployees).mockReturnValue({ data: { data: mechanics } } as ReturnType<typeof useEmployees>)
    renderDialog()

    expect(optionNames(screen.getByRole('combobox'))).toEqual([
      deHr.employees.deactivateDialog.unassign,
      'Mia Mechanikerin',
    ])
  })

  it('AUT-3044: picks one mechanic per site when the orders are at several sites', () => {
    mockQueries(twoSites)
    vi.mocked(useEmployees).mockReturnValue({ data: { data: mechanics } } as ReturnType<typeof useEmployees>)
    const { onConfirm } = renderDialog()

    const graz = screen.getByRole('combobox', { name: 'Übergeben an – Graz (1)' })
    const wien = screen.getByRole('combobox', { name: 'Übergeben an – Wien (1)' })
    expect(optionNames(graz)).not.toContain('Mia Mechanikerin')
    fireEvent.keyDown(wien, { key: 'Enter' })
    fireEvent.click(screen.getByRole('option', { name: 'Mia Mechanikerin' }))
    fireEvent.click(confirmButton())

    expect(onConfirm).toHaveBeenCalledWith('e1', [
      { siteId: 'graz', mechanicId: null },
      { siteId: 'wien', mechanicId: 'e2' },
    ])
  })

  it('AUT-3044: says so when a site has no mechanic', () => {
    mockQueries({
      ...twoSites,
      data: { count: 1, orders: [twoSites.data.orders[0]], sites: [{ siteId: 'wien', name: 'Wien', mechanicIds: [] }] },
    })
    renderDialog()

    expect(screen.getByText(deHr.employees.deactivateDialog.noSiteMechanic)).toBeInTheDocument()
  })
})
