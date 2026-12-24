import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { LoanerReturnCorrectionDialog } from './LoanerReturnCorrectionDialog'

const correct = vi.fn()
const booking = {
  id: 'b1',
  loanerVehicleId: 'lv1',
  customerId: 'c1',
  plannedFrom: '2026-01-01T08:00:00.000Z',
  returnedAt: '2026-01-02T08:00:00.000Z',
  odometerOut: 15000,
  odometerIn: 15100,
  fuelIn: 80,
}

vi.mock('@/api/loaner-vehicles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/loaner-vehicles')>()),
  useLoanerLastReturn: () => ({ data: { booking }, isError: false }),
  useLoanerVehicleDamages: () => ({ data: { data: [] } }),
  useCorrectLoanerReturn: () => ({ mutateAsync: correct, isPending: false }),
}))

function renderDialog() {
  correct.mockClear()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LoanerReturnCorrectionDialog vehicleId='lv1' onClose={vi.fn()} />
    </QueryClientProvider>,
  )
  fireEvent.change(document.getElementById('correction-reason') as HTMLTextAreaElement, { target: { value: 'Nachtrag' } })
}

const save = () => fireEvent.click(screen.getByRole('button', { name: 'Korrektur speichern' }))

describe('LoanerReturnCorrectionDialog begun damage (AUT-3980)', () => {
  it('sends a damage that was entered but not added', async () => {
    renderDialog()
    fireEvent.click(screen.getByRole('button', { name: 'Dach' }))
    fireEvent.change(screen.getByLabelText('Beschreibung'), { target: { value: 'Delle' } })
    save()
    await vi.waitFor(() => expect(correct).toHaveBeenCalledTimes(1))
    expect(correct.mock.calls[0][0].data.newDamages).toMatchObject([{ zone: 'ROOF', note: 'Delle' }])
  })

  it('blocks a damage without description at the field', () => {
    renderDialog()
    fireEvent.click(screen.getByRole('button', { name: 'Dach' }))
    save()
    expect(screen.getByText('Beschreibung eingeben')).toBeInTheDocument()
    expect(correct).not.toHaveBeenCalled()
  })
})
