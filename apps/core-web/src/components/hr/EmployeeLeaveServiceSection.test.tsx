import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Employee } from '@/api/employees'
import { registerGermanUiForTests } from '@/test/german-ui'
import { EmployeeLeaveServiceSection } from './EmployeeLeaveServiceSection'

registerGermanUiForTests()

const update = vi.hoisted(() => vi.fn())
const patchBalance = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('sonner', () => ({ toast }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('OWNER') }
})
vi.mock('@/api/employees', () => ({ useUpdateEmployee: () => ({ mutateAsync: update, isPending: false }) }))
vi.mock('@/api/hr', () => ({ usePatchLeaveBalance: () => ({ mutateAsync: patchBalance, isPending: false }) }))

const employee = {
  id: 'emp-1',
  hiredOn: '2020-03-01',
  leaveServiceFrom: null,
  leaveCountry: 'AT',
  leaveBalanceYear: 2026,
  leaveRaiseMinutes: 14400,
  averageWorkdayMinutes: 480,
} as Employee

const dateField = () => screen.getByLabelText('Dienstzeit für Urlaub ab')

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('EmployeeLeaveServiceSection', () => {
  it('prefills the hire date and saves an earlier service date', async () => {
    update.mockResolvedValue({})
    const onDirtyChange = vi.fn()
    render(<EmployeeLeaveServiceSection employee={employee} onDirtyChange={onDirtyChange} />)
    expect(dateField()).toHaveValue('01.03.2020')
    expect(screen.queryByRole('button', { name: 'Dienstzeit speichern' })).not.toBeInTheDocument()

    fireEvent.change(dateField(), { target: { value: '31.02.' } })
    expect(screen.queryByRole('button', { name: 'Dienstzeit speichern' })).not.toBeInTheDocument()

    fireEvent.change(dateField(), { target: { value: '01.05.1999' } })
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    fireEvent.click(screen.getByRole('button', { name: 'Dienstzeit speichern' }))

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Dienstzeit gespeichert'))
    expect(update).toHaveBeenCalledWith({ id: 'emp-1', data: { leaveServiceFrom: '1999-05-01' } })
  })

  it('confirms the suggested allowance with one click', async () => {
    patchBalance.mockResolvedValue({})
    render(<EmployeeLeaveServiceSection employee={employee} onDirtyChange={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Anspruch auf 30 Tage erhöhen' }))

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Urlaubsanspruch erhöht'))
    expect(patchBalance).toHaveBeenCalledWith({ employeeId: 'emp-1', data: { year: 2026, allowanceMinutes: 14400 } })
  })

  it('reports a failed confirmation', async () => {
    patchBalance.mockRejectedValue(new Error('Netzwerk'))
    render(<EmployeeLeaveServiceSection employee={employee} onDirtyChange={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Anspruch auf 30 Tage erhöhen' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('suggests nothing without a raise and shows nothing outside Austria', () => {
    const { rerender } = render(
      <EmployeeLeaveServiceSection employee={{ ...employee, leaveRaiseMinutes: null }} onDirtyChange={vi.fn()} />,
    )
    expect(screen.queryByTestId('employee-leave-raise')).not.toBeInTheDocument()

    rerender(<EmployeeLeaveServiceSection employee={{ ...employee, leaveCountry: 'DE' }} onDirtyChange={vi.fn()} />)
    expect(screen.queryByLabelText('Dienstzeit für Urlaub ab')).not.toBeInTheDocument()
  })
})
