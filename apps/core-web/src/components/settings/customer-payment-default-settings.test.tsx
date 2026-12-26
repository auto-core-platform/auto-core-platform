import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { CustomerPaymentDefaultSettings } from './customer-payment-default-settings'

const mutateAsync = vi.fn()
let data: { default_customer_payment_mode: string } | undefined = { default_customer_payment_mode: 'IMMEDIATE' }
vi.mock('@/api/useFinance', () => ({
  useFinanceSettings: () => ({ data }),
  useUpdateFinanceSettings: () => ({ mutateAsync, isPending: false }),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

registerGermanUiForTests()

describe('payment of new customers (AUT-4520)', () => {
  afterEach(cleanup)

  it('shows the company setting and saves a change', async () => {
    mutateAsync.mockResolvedValue(undefined)
    render(<CustomerPaymentDefaultSettings />)
    const trigger = screen.getByRole('combobox')
    expect(trigger).toHaveTextContent('Sofort')

    fireEvent.keyDown(trigger, { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('option', { name: 'Auf Rechnung' }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ default_customer_payment_mode: 'ON_ACCOUNT' }))
  })

  it('is disabled while the settings are not loaded', () => {
    data = undefined
    render(<CustomerPaymentDefaultSettings />)
    expect(screen.getByRole('combobox')).toBeDisabled()
  })
})
