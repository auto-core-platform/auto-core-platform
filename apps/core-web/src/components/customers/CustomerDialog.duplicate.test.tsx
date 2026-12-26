import { accessForRole } from '@/access/test-access'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CustomerDialog } from './CustomerDialog'
import * as customersApi from '@/api/customers'
import { findCustomerDuplicates, findCustomersByEmail } from '@/api/customer-duplicates'
import { fillRequiredCustomerFields } from '@/test/customer-dialog-fill'
import { deCustomers } from '@/test/de-customers'

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('OWNER') }))
vi.mock('@/api/customers')
vi.mock('@/api/customer-duplicates')
vi.mock('@/api/parts-pricing', () => ({ usePartsPriceGroups: () => ({ data: [] }) }))
vi.mock('@/api/labor', () => ({ useLaborPriceGroups: () => ({ data: [] }) }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: vi.fn(() => ({ data: { activeRole: 'OWNER' } })) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const D = deCustomers.dialog
const HIT = { id: 'cust-1', display_name: 'Max Mustermann', phone: '+43 664 1234567', vat_id: null, match_reasons: ['phone' as const] }
const create = vi.fn()

function renderFilled(phone: string) {
  render(
    <MemoryRouter>
      <CustomerDialog open={true} onOpenChange={vi.fn()} />
    </MemoryRouter>,
  )
  fillRequiredCustomerFields()
  fireEvent.change(screen.getByLabelText(D.lastName), { target: { value: 'Mustermann' } })
  fireEvent.change(screen.getByLabelText(D.phone), { target: { value: phone } })
}

const submit = () => fireEvent.click(screen.getByRole('button', { name: D.createCustomer }))

describe('CustomerDialog duplicate warning (AUT-2822)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    create.mockResolvedValue({ id: 'cust-2' })
    for (const hook of [customersApi.useCreateCustomer, customersApi.useUpdateCustomer]) {
      vi.mocked(hook).mockReturnValue({ mutateAsync: create, isPending: false } as never)
    }
    vi.mocked(findCustomerDuplicates).mockResolvedValue([HIT])
    vi.mocked(findCustomersByEmail).mockResolvedValue([])
  })

  afterEach(cleanup)

  it('WHEN the number is taken THEN nothing is saved and the existing customer is linked', async () => {
    renderFilled('0664 1234567')
    submit()

    expect(await screen.findByText('Max Mustermann, +43 664 1234567 gibt es schon')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: D.duplicate.open })).toHaveAttribute('href', '/customers/cust-1')
    expect(findCustomerDuplicates).toHaveBeenCalledWith({ phone: '0664 1234567', vatId: '' })
    expect(create).not.toHaveBeenCalled()
  })

  it('WHEN "Trotzdem neu anlegen" is pressed THEN all inputs are sent', async () => {
    renderFilled('0664 1234567')
    submit()
    fireEvent.click(await screen.findByRole('button', { name: D.duplicate.createAnyway }))

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ first_name: 'Ada', last_name: 'Mustermann', phone: '0664 1234567', address_zip: '1010' }),
    )
  })

  it('WHEN the number is edited after the warning THEN the stale warning goes and the new number is checked', async () => {
    renderFilled('0664 1234567')
    submit()
    await screen.findByTestId('customer-duplicate-warning')

    vi.mocked(findCustomerDuplicates).mockResolvedValue([])
    fireEvent.change(screen.getByLabelText(D.phone), { target: { value: '0699 7654321' } })
    expect(screen.queryByTestId('customer-duplicate-warning')).not.toBeInTheDocument()
    submit()

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
  })

  it('WHEN nobody else has the number THEN the customer is created without a warning', async () => {
    vi.mocked(findCustomerDuplicates).mockResolvedValue([])
    renderFilled('0699 7654321')
    submit()

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
    expect(screen.queryByTestId('customer-duplicate-warning')).not.toBeInTheDocument()
  })

  it('WHEN the lookup fails THEN the customer is still created', async () => {
    vi.mocked(findCustomerDuplicates).mockRejectedValue(new Error('offline'))
    renderFilled('0664 1234567')
    submit()

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
  })
})

describe('CustomerDialog shared e-mail (AUT-4311)', () => {
  const holder = { id: 'cust-1', display_name: 'Max Mustermann', phone: null, vat_id: null, match_reasons: ['email' as const] }

  beforeEach(() => {
    vi.clearAllMocks()
    create.mockResolvedValue({ id: 'cust-2' })
    for (const hook of [customersApi.useCreateCustomer, customersApi.useUpdateCustomer]) {
      vi.mocked(hook).mockReturnValue({ mutateAsync: create, isPending: false } as never)
    }
    vi.mocked(findCustomerDuplicates).mockResolvedValue([])
    vi.mocked(findCustomersByEmail).mockResolvedValue([holder])
  })

  afterEach(cleanup)

  it('WHEN a new customer gets a used address THEN the holder is named and linked and saving works', async () => {
    renderFilled('')
    fireEvent.change(screen.getByLabelText(D.email), { target: { value: 'max@example.at' } })

    const link = await screen.findByRole('link', { name: 'Adresse schon bei Max Mustermann' })
    expect(link).toHaveAttribute('href', '/customers/cust-1')
    expect(findCustomersByEmail).toHaveBeenCalledWith('max@example.at', undefined)
    submit()
    await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ email: 'max@example.at' })))
  })

  it('WHEN a customer is edited THEN the lookup leaves that customer out', async () => {
    render(
      <MemoryRouter>
        <CustomerDialog open={true} onOpenChange={vi.fn()} customer={{ id: 'cust-9', type: 'PRIVATE', first_name: 'Eva', last_name: 'Muster', email: 'max@example.at' } as never} />
      </MemoryRouter>,
    )

    expect(await screen.findByTestId('customer-shared-email')).toHaveTextContent('Adresse schon bei Max Mustermann')
    expect(findCustomersByEmail).toHaveBeenCalledWith('max@example.at', 'cust-9')
  })

  it('WHEN nobody else uses the address or the lookup fails THEN there is no hint', async () => {
    vi.mocked(findCustomersByEmail).mockRejectedValue(new Error('down'))
    renderFilled('')
    fireEvent.change(screen.getByLabelText(D.email), { target: { value: 'neu@example.at' } })

    await waitFor(() => expect(findCustomersByEmail).toHaveBeenCalled())
    expect(screen.queryByTestId('customer-shared-email')).not.toBeInTheDocument()
  })
})
