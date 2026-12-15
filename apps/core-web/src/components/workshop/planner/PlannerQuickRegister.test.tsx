import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PlannerQuickRegister } from './PlannerQuickRegister'
import { deWorkshop } from '@/test/de-workshop'

const mocks = vi.hoisted(() => ({ register: vi.fn() }))
vi.mock('@/api/workshop', () => ({
  useRegisterIntake: () => ({ mutateAsync: mocks.register, isPending: false }),
  useWorkshopSearch: () => ({ data: undefined }),
}))

const oi = deWorkshop.orderIntake

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function openForm(searchTerm: string) {
  render(<PlannerQuickRegister searchTerm={searchTerm} onCreated={vi.fn()} onExisting={vi.fn()} />)
  fireEvent.click(screen.getByTestId('planner-quick-register-open'))
}

function fillVehicle() {
  fireEvent.change(screen.getByLabelText(oi.makePlaceholder), { target: { value: 'VW' } })
  fireEvent.change(screen.getByLabelText(oi.modelPlaceholder), { target: { value: 'Golf' } })
  fireEvent.change(screen.getByLabelText(oi.yearPlaceholder), { target: { value: '2018' } })
}

describe('PlannerQuickRegister disabled reason', () => {
  function fillAddress() {
    fireEvent.change(screen.getByLabelText(oi.street), { target: { value: 'Hauptstraße 1' } })
    fireEvent.change(screen.getByLabelText(oi.zip), { target: { value: '1010' } })
    fireEvent.change(screen.getByLabelText(oi.city), { target: { value: 'Wien' } })
  }

  it('marks both names as required and shows the missing-name reason under the disabled save button', () => {
    openForm('W-1234')
    fillVehicle()
    fireEvent.change(screen.getByLabelText(oi.lastName), { target: { value: 'Customer' } })
    fillAddress()

    expect(screen.getByLabelText(oi.firstName)).toHaveAttribute('aria-required', 'true')
    expect(screen.getByLabelText(oi.lastName)).toHaveAttribute('aria-required', 'true')
    const save = screen.getByRole('button', { name: deWorkshop.planner.quickRegister.save })
    expect(save).toBeDisabled()
    expect(save).not.toHaveAttribute('title')
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(/Vorname/)
    expect(save).toHaveAccessibleDescription(/Vorname/)
    fireEvent.click(save)
    expect(mocks.register).not.toHaveBeenCalled()
  })

  it('enables save without a reason line once names and vehicle are complete', () => {
    openForm('W-1234')
    fillVehicle()
    fireEvent.change(screen.getByLabelText(oi.firstName), { target: { value: 'Pilot' } })
    fireEvent.change(screen.getByLabelText(oi.lastName), { target: { value: 'Customer' } })
    fillAddress()

    expect(screen.getByRole('button', { name: deWorkshop.planner.quickRegister.save })).toBeEnabled()
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
  })
})
