import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import ExtraWorkDialog from './ExtraWorkDialog'

const mockResolve = vi.fn()

vi.mock('@/api/workshop-extra-work', () => ({
  useResolveWorkshopExtraWork: () => ({ mutateAsync: mockResolve, isPending: false }),
}))

registerGermanUiForTests()

const conflict = { estimateNumber: 'KV-2026-0004', approvedGross: '323.88', currentGross: '611.88', declined: true }

const renderDialog = () =>
  render(<ExtraWorkDialog orderId="order-1" conflict={conflict} resume={vi.fn()} onClose={vi.fn()} />)

describe('ExtraWorkDialog (AUT-3871)', () => {
  afterEach(() => {
    cleanup()
    mockResolve.mockReset()
  })

  it('focuses the preselected way, so the hint tooltip does not open over the amounts', async () => {
    renderDialog()

    await waitFor(() => expect(screen.getByRole('radio', { name: /begrenzen/i })).toHaveFocus())
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('starts with the German amount and takes a whole number too', async () => {
    mockResolve.mockResolvedValue({})
    renderDialog()
    fireEvent.click(screen.getByRole('radio', { name: /zugestimmt/i }))
    const amount = screen.getByRole('textbox', { name: /Betrag/ })
    expect(amount).toHaveValue('611,88')
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Erika Musterfrau' } })
    fireEvent.change(amount, { target: { value: '612' } })

    fireEvent.submit(screen.getByTestId('extra-work-consent').closest('form')!)

    await waitFor(() => expect(mockResolve).toHaveBeenCalled())
    expect(mockResolve.mock.calls[0][0].body).toMatchObject({ amount_gross: '612.00' })
  })

  it('accepts the amount with a decimal comma and sends it with a point', async () => {
    mockResolve.mockResolvedValue({})
    renderDialog()
    fireEvent.click(screen.getByRole('radio', { name: /zugestimmt/i }))
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Erika Musterfrau' } })
    fireEvent.change(screen.getByRole('textbox', { name: /Betrag/ }), { target: { value: '611,88' } })

    fireEvent.submit(screen.getByTestId('extra-work-consent').closest('form')!)

    await waitFor(() => expect(mockResolve).toHaveBeenCalled())
    expect(mockResolve.mock.calls[0][0].body).toMatchObject({ mode: 'CUSTOMER_AGREED', amount_gross: '611.88' })
  })
})
