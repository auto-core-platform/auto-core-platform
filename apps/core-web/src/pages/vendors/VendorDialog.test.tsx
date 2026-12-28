import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import deFinance from '../../../../../locales/de/finance.json'
import enFinance from '../../../../../locales/en/finance.json'
import { VendorDialog } from './VendorDialog'
import { VENDOR_ACCOUNT_NUMBER_MAX_LENGTH, VENDOR_NAME_MAX_LENGTH } from './vendor-fields'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))

const fill = (name: string, account: string) => {
  fireEvent.change(screen.getByLabelText(deFinance.columns.name), { target: { value: name } })
  fireEvent.change(screen.getByLabelText(deFinance.columns.email), { target: { value: 'a@b.at' } })
  fireEvent.change(screen.getByLabelText(deFinance.vendors.dialog.accountNumber), { target: { value: account } })
  fireEvent.click(screen.getByRole('button', { name: deFinance.vendors.dialog.saveVendor }))
}

describe('VendorDialog text validation (AUT-1834)', () => {
  const onCreate = vi.fn()
  beforeEach(() => {
    onCreate.mockReset()
    vi.mocked(fetchWithAuth).mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: [], meta: {} }) } as Response)
    render(
      <QueryClientProvider client={new QueryClient()}>
        <VendorDialog open onOpenChange={() => {}} onCreate={onCreate} />
      </QueryClientProvider>,
    )
  })

  it('blocks a whitespace-only name with a field error', () => {
    fill('   ', '')
    expect(onCreate).not.toHaveBeenCalled()
    expect(screen.getByText(deFinance.vendors.dialog.errors.nameRequired)).toBeInTheDocument()
    expect(screen.getByLabelText(deFinance.columns.name)).toHaveAttribute('aria-invalid', 'true')
  })

  it('sends a blank account number as null', () => {
    fill('Bosch', '  ')
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ name: 'Bosch', account_number: null }))
  })

  it('submits trimmed values', () => {
    fill('  Bosch ', ' K-1 ')
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ name: 'Bosch', account_number: 'K-1' }))
  })

  it('limits input length like the API', () => {
    expect(screen.getByLabelText(deFinance.columns.name)).toHaveAttribute('maxLength', String(VENDOR_NAME_MAX_LENGTH))
    expect(screen.getByLabelText(deFinance.vendors.dialog.accountNumber)).toHaveAttribute(
      'maxLength',
      String(VENDOR_ACCOUNT_NUMBER_MAX_LENGTH),
    )
  })

  it('has English copy for the field errors', () => {
    expect(enFinance.vendors.dialog.errors).toEqual({
      nameRequired: 'Name must not be blank',
      accountNumberRequired: 'Account number must not be blank',
      nameTooLong: 'Name must be at most {{max}} characters',
      accountNumberTooLong: 'Account number must be at most {{max}} characters',
      phoneInvalid: 'Not a valid phone number',
    })
  })
})
