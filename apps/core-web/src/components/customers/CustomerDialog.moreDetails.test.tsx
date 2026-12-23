import { accessForRole } from '@/access/test-access'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CustomerDialog } from './CustomerDialog'
import * as customersApi from '@/api/customers'
import type { Customer } from '@/api/types'
import { fillRequiredCustomerFields } from '@/test/customer-dialog-fill'
import { deCustomers } from '@/test/de-customers'

const session = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'SALES' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(session.role) }))
vi.mock('@/api/customers')
vi.mock('@/api/labor', () => ({ useLaborPriceGroups: () => ({ data: [] }) }))
vi.mock('@/api/auth-session', () => ({
  useAuthSession: vi.fn(() => ({ data: { activeRole: 'OWNER' } })),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const dialog = deCustomers.dialog
const moreTrigger = () => screen.getByRole('button', { name: dialog.moreDetails })
const sectionHidden = () => screen.getByLabelText(dialog.country).closest('[hidden]') !== null

function mockApi(createCustomer = vi.fn().mockResolvedValue({ id: 'c-1' })) {
  vi.mocked(customersApi.useCreateCustomer).mockReturnValue({
    mutateAsync: createCustomer,
    isPending: false,
  } as unknown as ReturnType<typeof customersApi.useCreateCustomer>)
  vi.mocked(customersApi.useUpdateCustomer).mockReturnValue({
    mutateAsync: vi.fn(),
    isPending: false,
  } as unknown as ReturnType<typeof customersApi.useUpdateCustomer>)
  return createCustomer
}

function renderDialog(customer?: Partial<Customer>) {
  return render(
    <MemoryRouter>
      <CustomerDialog open onOpenChange={vi.fn()} customer={customer as Customer | undefined} />
    </MemoryRouter>,
  )
}

describe('CustomerDialog core fields and "more details"', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    session.role = 'ADMIN'
  })
  afterEach(cleanup)

  it('creates with the extra section collapsed, the first name focused and names marked required and the address hinted as needed for orders', async () => {
    mockApi()
    renderDialog()

    expect(moreTrigger().getAttribute('aria-expanded')).toBe('false')
    expect(sectionHidden()).toBe(true)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(dialog.firstName)))
    expect(screen.getByLabelText(dialog.lastName).getAttribute('aria-required')).toBe('true')
    expect(screen.getByLabelText(dialog.firstName).getAttribute('aria-required')).toBe('true')
    for (const label of [dialog.street, dialog.zip, dialog.city]) {
      expect(screen.getByLabelText(label).getAttribute('aria-required')).toBeNull()
    }
    expect(screen.getAllByText(dialog.neededForOrders)).toHaveLength(3)
    expect(screen.getByText(dialog.requiredHint)).toBeTruthy()
  })

  it('opens the section on click so every former field stays reachable', () => {
    mockApi()
    renderDialog()
    fireEvent.click(moreTrigger())

    expect(moreTrigger().getAttribute('aria-expanded')).toBe('true')
    expect(sectionHidden()).toBe(false)
    for (const label of [dialog.country, dialog.paymentTerms.days, dialog.paymentTerms.text]) {
      expect(screen.getByLabelText(label)).toBeTruthy()
    }
  })

  it('shows the payment terms of an existing customer without an extra click', () => {
    mockApi()
    renderDialog({ id: 'c-1', type: 'PRIVATE', last_name: 'Muster', payment_terms_days: 14, payment_terms_text: 'netto' })

    expect(moreTrigger().getAttribute('aria-expanded')).toBe('true')
    expect((screen.getByLabelText(dialog.paymentTerms.days) as HTMLInputElement).value).toBe('14')
    expect(sectionHidden()).toBe(false)
  })

  it('keeps the section closed when an existing customer has only core data', () => {
    mockApi()
    renderDialog({ id: 'c-1', type: 'PRIVATE', last_name: 'Muster', address_country: 'AT' })
    expect(moreTrigger().getAttribute('aria-expanded')).toBe('false')
  })

  it('submits with Enter in the last core field (keyboard only)', async () => {
    const createCustomer = mockApi()
    renderDialog()

    fireEvent.change(screen.getByLabelText(dialog.lastName), { target: { value: 'Muster' } })
    fillRequiredCustomerFields()
    fireEvent.submit(screen.getByLabelText(dialog.email).closest('form') as HTMLFormElement)

    await waitFor(() => expect(createCustomer).toHaveBeenCalled())
    expect(createCustomer.mock.calls[0][0]).toMatchObject({ last_name: 'Muster' })
  })

  it('opens the section and sends nothing when a hidden field is invalid', async () => {
    const createCustomer = mockApi()
    renderDialog()

    fireEvent.change(screen.getByLabelText(dialog.lastName), { target: { value: 'Muster' } })
    fillRequiredCustomerFields()
    fireEvent.change(screen.getByLabelText(dialog.paymentTerms.days), { target: { value: '-3' } })
    expect(moreTrigger().getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: dialog.createCustomer }))

    await waitFor(() => expect(moreTrigger().getAttribute('aria-expanded')).toBe('true'))
    expect(createCustomer).not.toHaveBeenCalled()
  })

  it('reopens the section on a repeated invalid submit', async () => {
    mockApi()
    renderDialog()
    fireEvent.change(screen.getByLabelText(dialog.lastName), { target: { value: 'Muster' } })
    fillRequiredCustomerFields()
    fireEvent.change(screen.getByLabelText(dialog.paymentTerms.days), { target: { value: '-3' } })
    fireEvent.click(screen.getByRole('button', { name: dialog.createCustomer }))
    await waitFor(() => expect(moreTrigger().getAttribute('aria-expanded')).toBe('true'))

    fireEvent.click(moreTrigger())
    expect(moreTrigger().getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: dialog.createCustomer }))
    await waitFor(() => expect(moreTrigger().getAttribute('aria-expanded')).toBe('true'))
  })

  it('marks the company name as required for a company and focuses it', async () => {
    mockApi()
    renderDialog({ type: 'COMPANY', company_name: '' })
    expect(screen.getByLabelText(dialog.companyName).getAttribute('aria-required')).toBe('true')
    expect(screen.getByLabelText(dialog.lastName).getAttribute('aria-required')).toBe('false')
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(dialog.companyName)))
  })

  it('offers SALES no payment-terms fields and sends none on save', async () => {
    session.role = 'SALES'
    mockApi()
    const updateCustomer = vi.fn().mockResolvedValue({ id: 'c-1' })
    vi.mocked(customersApi.useUpdateCustomer).mockReturnValue({
      mutateAsync: updateCustomer,
      isPending: false,
    } as unknown as ReturnType<typeof customersApi.useUpdateCustomer>)
    renderDialog({
      id: 'c-1',
      type: 'PRIVATE',
      first_name: 'Ada',
      last_name: 'Lovelace',
      payment_terms_days: 30,
      payment_terms_text: 'Netto 30',
    })

    expect(screen.queryByLabelText(dialog.paymentTerms.days)).toBeNull()
    expect(screen.queryByLabelText(dialog.paymentTerms.text)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: dialog.saveChanges }))

    await waitFor(() => expect(updateCustomer).toHaveBeenCalled())
    const sent = updateCustomer.mock.calls[0][0].data
    expect(sent).not.toHaveProperty('payment_terms_days')
    expect(sent).not.toHaveProperty('payment_terms_text')
  })
})
