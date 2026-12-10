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
})
