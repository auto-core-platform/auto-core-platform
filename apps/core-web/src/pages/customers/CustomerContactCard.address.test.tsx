import { accessForRole } from '@/access/test-access'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { MemoryRouter } from 'react-router-dom'
import * as customersApi from '@/api/customers'
import { deCustomers } from '@/test/de-customers'
import { CustomerContactCard } from './CustomerContactCard'

vi.mock('@/api/customers')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() } }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { customFieldsEnabled: false } }) }))
vi.mock('@/features/tyre-storage/TyreSetsSummary', () => ({ TyreSetsSummary: () => null }))

const CUSTOMER = {
  id: 'cust-1',
  type: 'PRIVATE',
  legacy_ids: [],
  company_name: null,
  first_name: 'Max',
  last_name: 'Muster',
  email: 'max@example.test',
  phone: null,
  vat_id: null,
  address_street: 'Hauptstrasse 1',
  address_zip: '1050',
  address_city: 'Wien',
  address_country: 'AT',
}

const refusal = (field_issues: Array<{ field: string; code: string }>) =>
  Object.assign(new Error('Failed'), { status: 400, data: { code: 'CUSTOMER_VALIDATION_FAILED', field_issues } })

function setup(mutateAsync: ReturnType<typeof vi.fn>) {
  vi.mocked(customersApi.useUpdateCustomer).mockReturnValue({ mutateAsync, isPending: false } as never)
  render(<MemoryRouter><CustomerContactCard customer={CUSTOMER as never} /></MemoryRouter>)
}

describe('CustomerContactCard address (AUT-2828)', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(cleanup)

  it('saves a move from AT to DE in one PATCH from the address block', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ id: 'cust-1' })
    setup(mutateAsync)

    fireEvent.click(screen.getByTestId('customer-address-block-open'))
    fireEvent.change(screen.getByLabelText(deCustomers.detail.fields.zip), { target: { value: '80331' } })
    fireEvent.change(screen.getByLabelText(deCustomers.detail.fields.city), { target: { value: 'München' } })
    fireEvent.change(screen.getByLabelText(deCustomers.detail.fields.country), { target: { value: 'DE' } })
    fireEvent.click(screen.getByRole('button', { name: deCustomers.detail.addressBlock.save }))

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({ id: 'cust-1', data: { address_zip: '80331', address_city: 'München', address_country: 'DE' } }),
    )
    expect(toast.success).toHaveBeenCalledWith(deCustomers.detail.updated)
    expect(screen.queryByTestId('customer-address-block')).not.toBeInTheDocument()
  })

  it('names the reason at the ZIP field of the block and keeps the input', async () => {
    const mutateAsync = vi.fn().mockRejectedValue(refusal([{ field: 'address_zip', code: 'invalid_zip' }]))
    setup(mutateAsync)

    fireEvent.click(screen.getByTestId('customer-address-block-open'))
    const zip = screen.getByLabelText(deCustomers.detail.fields.zip)
    fireEvent.change(zip, { target: { value: '80331' } })
    fireEvent.click(screen.getByRole('button', { name: deCustomers.detail.addressBlock.save }))

    expect(await screen.findByRole('alert')).toHaveTextContent('PLZ passt nicht zu Österreich (4 Ziffern)')
    expect(zip).toHaveValue('80331')
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('names the reason at the ZIP field for an inline ZIP edit, keeps the editor and offers no reload', async () => {
    const mutateAsync = vi.fn().mockRejectedValue(refusal([{ field: 'address_zip', code: 'invalid_zip' }]))
    setup(mutateAsync)

    fireEvent.click(screen.getByRole('button', { name: '1050' }))
    const input = screen.getByLabelText(deCustomers.detail.aria.zip)
    fireEvent.change(input, { target: { value: '80331' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(await screen.findByRole('alert')).toHaveTextContent('PLZ passt nicht zu Österreich (4 Ziffern)')
    expect(screen.getByLabelText(deCustomers.detail.aria.zip)).toHaveValue('80331')
    expect(screen.queryByRole('button', { name: /erneut laden/i })).not.toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('names the reason at the country field for an inline country edit and keeps the input', async () => {
    const mutateAsync = vi.fn().mockRejectedValue(refusal([
      { field: 'address_zip', code: 'invalid_zip' },
      { field: 'address_country', code: 'invalid_zip_for_country' },
    ]))
    setup(mutateAsync)

    fireEvent.click(screen.getByRole('button', { name: 'Österreich' }))
    const input = screen.getByLabelText(deCustomers.detail.aria.country)
    fireEvent.change(input, { target: { value: 'DE' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(await screen.findByRole('alert')).toHaveTextContent('PLZ 1050 passt nicht zum neuen Land – Adresse zusammen ändern')
    expect(screen.getByLabelText(deCustomers.detail.aria.country)).toHaveValue('DE')
    expect(screen.queryByRole('button', { name: /erneut laden/i })).not.toBeInTheDocument()
  })

  it('still toasts a connection failure of the block without a field reason', async () => {
    setup(vi.fn().mockRejectedValue(new Error('Failed to fetch')))

    fireEvent.click(screen.getByTestId('customer-address-block-open'))
    fireEvent.change(screen.getByLabelText(deCustomers.detail.fields.city), { target: { value: 'Graz' } })
    fireEvent.click(screen.getByRole('button', { name: deCustomers.detail.addressBlock.save }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deCustomers.detail.updateFailed))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
