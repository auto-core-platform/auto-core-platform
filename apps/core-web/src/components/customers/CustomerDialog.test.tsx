import { accessForRole } from '@/access/test-access'
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { CustomerDialog } from './CustomerDialog'
import * as customersApi from '@/api/customers'
import type { Customer } from '@/api/types'
import { CUSTOMER_FIELD_MAX_LENGTH } from '@/constants/field-limits'
import deCommon from '../../../../../locales/de/common.json'
import { fillRequiredCustomerFields } from '@/test/customer-dialog-fill'
import { deCustomers } from '@/test/de-customers'

const mockNavigate = vi.fn()
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  }
})

vi.mock('@/api/customers')
vi.mock('@/api/parts-pricing', () => ({ usePartsPriceGroups: () => ({ data: [] }) }))
vi.mock('@/api/labor', () => ({
  useLaborPriceGroups: () => ({ data: [] }),
}))
vi.mock('@/api/auth-session', () => ({
  useAuthSession: vi.fn(() => ({ data: { activeRole: 'OWNER' } })),
}))
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

const D_FIRST = deCustomers.dialog.firstName
const D_LAST = deCustomers.dialog.lastName
const D_STREET = deCustomers.dialog.street
const D_ZIP = deCustomers.dialog.zip
const D_CITY = deCustomers.dialog.city
const ADDRESS = { address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' }
const settleTicks = () => new Promise((done) => setTimeout(done, 50))

describe('CustomerDialog create flow', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    cleanup()
  })

  it('shows a Customer created toast whose Open action opens the new customer', async () => {
    const createCustomer = vi.fn().mockResolvedValue({ id: 'cust-9', first_name: 'Ada', last_name: 'Lovelace' })
    vi.mocked(customersApi.useCreateCustomer).mockReturnValue({
      mutateAsync: createCustomer,
      isPending: false,
    } as unknown as ReturnType<typeof customersApi.useCreateCustomer>)
    vi.mocked(customersApi.useUpdateCustomer).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof customersApi.useUpdateCustomer>)

    render(
      <MemoryRouter>
        <CustomerDialog open={true} onOpenChange={vi.fn()} />
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText(deCustomers.dialog.firstName), { target: { value: 'Ada' } })
    fireEvent.change(screen.getByLabelText(deCustomers.dialog.lastName), { target: { value: 'Lovelace' } })
    fillRequiredCustomerFields()
    fireEvent.click(screen.getByRole('button', { name: deCustomers.dialog.createCustomer }))

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(
        deCustomers.dialog.created,
        expect.objectContaining({ action: expect.objectContaining({ label: deCommon.actions.open }) }),
      )
    })
    const [, toastOptions] = vi.mocked(toast.success).mock.calls[0] as unknown as [
      string,
      { action: { onClick: () => void } },
    ]
    mockNavigate.mockClear()
    toastOptions.action.onClick()

    expect(mockNavigate).toHaveBeenCalledWith('/customers/cust-9')
  })
})

describe('CustomerDialog email contact confirmation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    cleanup()
  })

  const CHECKBOX_LABEL = deCustomers.dialog.contactEmailOkLabel

  it('sends contact_email_ok with a new customer and explains why it matters', async () => {
    const createCustomer = vi.fn().mockResolvedValue({ id: 'cust-9' })
    vi.mocked(customersApi.useCreateCustomer).mockReturnValue({
      mutateAsync: createCustomer,
      isPending: false,
    } as unknown as ReturnType<typeof customersApi.useCreateCustomer>)
    vi.mocked(customersApi.useUpdateCustomer).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof customersApi.useUpdateCustomer>)

    render(
      <MemoryRouter>
        <CustomerDialog open={true} onOpenChange={vi.fn()} />
      </MemoryRouter>,
    )

    expect(screen.queryByText(deCustomers.dialog.contactEmailOkDescriptionEstimate)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: deCustomers.dialog.contactEmailOkInfoAria }))
    expect(
      await screen.findAllByText(deCustomers.dialog.contactEmailOkDescriptionEstimate),
    ).not.toHaveLength(0)
    const checkbox = screen.getByRole('checkbox', { name: CHECKBOX_LABEL })
    expect(checkbox.getAttribute('aria-checked')).toBe('false')

    fireEvent.change(screen.getByLabelText(deCustomers.dialog.firstName), { target: { value: 'Ada' } })
    fireEvent.change(screen.getByLabelText(deCustomers.dialog.lastName), { target: { value: 'Lovelace' } })
    fillRequiredCustomerFields()
    fireEvent.click(checkbox)
    fireEvent.click(screen.getByRole('button', { name: deCustomers.dialog.createCustomer }))

    await waitFor(() => expect(createCustomer).toHaveBeenCalled())
    expect(createCustomer.mock.calls[0][0]).toMatchObject({ contact_email_ok: true })
  })

  it('shows the stored value on edit and sends the changed value with the update', async () => {
    const updateCustomer = vi.fn().mockResolvedValue({ id: 'cust-1' })
    vi.mocked(customersApi.useCreateCustomer).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof customersApi.useCreateCustomer>)
    vi.mocked(customersApi.useUpdateCustomer).mockReturnValue({
      mutateAsync: updateCustomer,
      isPending: false,
    } as unknown as ReturnType<typeof customersApi.useUpdateCustomer>)

    render(
      <MemoryRouter>
        <CustomerDialog
          open={true}
          onOpenChange={vi.fn()}
          customer={
            {
              id: 'cust-1',
              type: 'PRIVATE',
              first_name: 'Ada',
              last_name: 'Lovelace',
              ...ADDRESS,
              email: 'ada@example.test',
              contact_email_ok: true,
            } as never
          }
        />
      </MemoryRouter>,
    )

    const checkbox = screen.getByRole('checkbox', { name: CHECKBOX_LABEL })
    expect(checkbox.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(checkbox)
    fireEvent.click(screen.getByRole('button', { name: deCustomers.dialog.saveChanges }))

    await waitFor(() => expect(updateCustomer).toHaveBeenCalled())
    expect(updateCustomer.mock.calls[0][0]).toMatchObject({ id: 'cust-1', data: { contact_email_ok: false } })
  })

  it('withdraws the confirmation when the address changes, even with the box ticked', async () => {
    const updateCustomer = vi.fn().mockResolvedValue({ id: 'cust-1' })
    vi.mocked(customersApi.useCreateCustomer).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof customersApi.useCreateCustomer>)
    vi.mocked(customersApi.useUpdateCustomer).mockReturnValue({
      mutateAsync: updateCustomer,
      isPending: false,
    } as unknown as ReturnType<typeof customersApi.useUpdateCustomer>)

    render(
      <MemoryRouter>
        <CustomerDialog
          open={true}
          onOpenChange={vi.fn()}
          customer={
            {
              id: 'cust-1',
              type: 'PRIVATE',
              first_name: 'Ada',
              last_name: 'Lovelace',
              ...ADDRESS,
              email: 'ada@example.test',
              contact_email_ok: true,
            } as never
          }
        />
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByDisplayValue('ada@example.test'), {
      target: { value: 'ada@new.example.test' },
    })
    expect(screen.getByRole('checkbox', { name: CHECKBOX_LABEL }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: deCustomers.dialog.saveChanges }))

    await waitFor(() => expect(updateCustomer).toHaveBeenCalled())
    expect(updateCustomer.mock.calls[0][0]).toMatchObject({
      id: 'cust-1',
      data: { email: 'ada@new.example.test', contact_email_ok: false },
    })
  })
})

describe('CustomerDialog on a phone', () => {
  afterEach(() => {
    cleanup()
  })

  it('is full screen with a single-column form and the primary action in the pinned footer', () => {
    vi.mocked(customersApi.useCreateCustomer).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof customersApi.useCreateCustomer>)
    vi.mocked(customersApi.useUpdateCustomer).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof customersApi.useUpdateCustomer>)

    render(
      <MemoryRouter>
        <CustomerDialog open={true} onOpenChange={vi.fn()} />
      </MemoryRouter>,
    )

    const dialog = screen.getByRole('dialog')
    expect(dialog.className).toContain('max-sm:h-dvh')
    const submit = screen.getByRole('button', { name: deCustomers.dialog.createCustomer })
    expect(submit).toHaveAttribute('type', 'submit')
    expect(submit).toHaveAttribute('form', 'customer-dialog-form')
    expect(dialog.querySelector('.dialog-body')?.contains(submit)).toBe(false)
    expect(dialog.querySelector('.grid')).toHaveClass('grid-cols-1', 'sm:grid-cols-2')
    expect(dialog.querySelectorAll('.grid-cols-2:not(.sm\\:grid-cols-2)')).toHaveLength(0)
  })
})

describe('CustomerDialog optional e-mail and refused fields (AUT-800)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    cleanup()
  })

  function mockMutations(options: { create?: ReturnType<typeof vi.fn>; update?: ReturnType<typeof vi.fn> }) {
    vi.mocked(customersApi.useCreateCustomer).mockReturnValue({
      mutateAsync: options.create ?? vi.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof customersApi.useCreateCustomer>)
    vi.mocked(customersApi.useUpdateCustomer).mockReturnValue({
      mutateAsync: options.update ?? vi.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof customersApi.useUpdateCustomer>)
  }

  function fillNames() {
    fireEvent.change(screen.getByLabelText(deCustomers.dialog.firstName), { target: { value: 'Ada' } })
    fireEvent.change(screen.getByLabelText(deCustomers.dialog.lastName), { target: { value: 'Lovelace' } })
    fillRequiredCustomerFields()
  }

  it('creates a customer without an e-mail and sends no empty string for it', async () => {
    const createCustomer = vi.fn().mockResolvedValue({ id: 'cust-9' })
    mockMutations({ create: createCustomer })

    render(
      <MemoryRouter>
        <CustomerDialog open={true} onOpenChange={vi.fn()} />
      </MemoryRouter>,
    )
    fillNames()
    fireEvent.change(screen.getByLabelText(deCustomers.dialog.email), { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: deCustomers.dialog.createCustomer }))

    await waitFor(() => expect(createCustomer).toHaveBeenCalled())
    expect(createCustomer.mock.calls[0][0].email).toBeUndefined()
  })

  it('keeps the create button disabled and names the missing required fields under it', async () => {
    const createCustomer = vi.fn().mockResolvedValue({ id: 'cust-9' })
    const onOpenChange = vi.fn()
    mockMutations({ create: createCustomer })

    render(
      <MemoryRouter>
        <CustomerDialog open={true} onOpenChange={onOpenChange} />
      </MemoryRouter>,
    )
    fireEvent.change(screen.getByLabelText(deCustomers.dialog.email), { target: { value: 'ada@example.test' } })

    const create = screen.getByRole('button', { name: deCustomers.dialog.createCustomer })
    expect(create).toBeDisabled()
    const fields = [D_FIRST, D_LAST].join(', ')
    expect(screen.getByText(deCustomers.dialog.blockedReason.replace('{{fields}}', fields))).toBeTruthy()
    for (const label of [D_FIRST, D_LAST]) {
      expect(screen.getByLabelText(label)).toHaveAttribute('aria-required', 'true')
    }
    for (const label of [D_STREET, D_ZIP, D_CITY]) {
      expect(screen.getByLabelText(label)).not.toHaveAttribute('aria-required')
    }
    expect(createCustomer).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
  })

  it('shows no name message before the first submit while a first name is typed', async () => {
    mockMutations({ create: vi.fn() })
    render(
      <MemoryRouter>
        <CustomerDialog open={true} onOpenChange={vi.fn()} />
      </MemoryRouter>,
    )
    fireEvent.change(screen.getByLabelText(deCustomers.dialog.firstName), { target: { value: 'Max' } })
    fireEvent.change(screen.getByLabelText(deCustomers.dialog.firstName), { target: { value: '' } })
    await settleTicks()
    expect(screen.queryByText(deCustomers.dialog.errors.nameRequired)).toBeNull()
  })

  it('drops a field from the reason once it is filled', async () => {
    mockMutations({ create: vi.fn() })
    render(
      <MemoryRouter>
        <CustomerDialog open={true} onOpenChange={vi.fn()} />
      </MemoryRouter>,
    )
    expect(screen.getByText(/^Pflichtfelder fehlen: /).textContent).toContain(D_FIRST)

    fireEvent.change(screen.getByLabelText(deCustomers.dialog.firstName), { target: { value: 'Max' } })

    await waitFor(() => expect(screen.getByText(/^Pflichtfelder fehlen: /).textContent).not.toContain(D_FIRST))
  })

  it('refuses a name made of spaces only', async () => {
    const createCustomer = vi.fn().mockResolvedValue({ id: 'cust-9' })
    mockMutations({ create: createCustomer })

    render(
      <MemoryRouter>
        <CustomerDialog open={true} onOpenChange={vi.fn()} />
      </MemoryRouter>,
    )
    fireEvent.change(screen.getByLabelText(deCustomers.dialog.lastName), { target: { value: '   ' } })
    fillRequiredCustomerFields()

    expect(screen.getByRole('button', { name: deCustomers.dialog.createCustomer })).toBeDisabled()
    expect(screen.getByText(/^Pflichtfelder fehlen: /).textContent).toContain(D_LAST)
    expect(createCustomer).not.toHaveBeenCalled()
  })

  it.each([
    ['only a last name', '', 'Muster', D_FIRST],
    ['only a first name', 'Max', '', D_LAST],
  ])('blocks a private customer with %s', async (_label, firstName, lastName, missingLabel) => {
    const createCustomer = vi.fn().mockResolvedValue({ id: 'cust-9' })
    mockMutations({ create: createCustomer })

    render(
      <MemoryRouter>
        <CustomerDialog open={true} onOpenChange={vi.fn()} />
      </MemoryRouter>,
    )
    fireEvent.change(screen.getByLabelText(deCustomers.dialog.firstName), { target: { value: firstName } })
    fireEvent.change(screen.getByLabelText(deCustomers.dialog.lastName), { target: { value: lastName } })
    fillRequiredCustomerFields({ firstName: true })

    expect(screen.getByRole('button', { name: deCustomers.dialog.createCustomer })).toBeDisabled()
    expect(screen.getByText(/^Pflichtfelder fehlen: /).textContent).toContain(missingLabel)
    expect(createCustomer).not.toHaveBeenCalled()
  })

  it.each([
    ['street', 'address_street', deCustomers.dialog.street],
    ['zip', 'address_zip', deCustomers.dialog.zip],
    ['city', 'address_city', deCustomers.dialog.city],
  ] as const)('creates a company customer without %s and marks it as needed for orders (AUT-2711)', async (_field, key, label) => {
    const createCustomer = vi.fn().mockResolvedValue({ id: 'cust-9' })
    mockMutations({ create: createCustomer })
    const initialValues = { type: 'COMPANY' as const, company_name: 'Muster GmbH', ...ADDRESS, [key]: '' }
    render(
      <MemoryRouter>
        <CustomerDialog open={true} onOpenChange={vi.fn()} initialValues={initialValues} />
      </MemoryRouter>,
    )
    expect(screen.getByLabelText(label)).toHaveAccessibleDescription(deCustomers.dialog.neededForOrders)
    expect(screen.queryByText(/^Pflichtfelder fehlen: /)).toBeNull()
    const create = screen.getByRole('button', { name: deCustomers.dialog.createCustomer })
    expect(create).toBeEnabled()
    fireEvent.click(create)
    await waitFor(() => expect(createCustomer).toHaveBeenCalledTimes(1))
  })

  it('refuses a company without a company name', async () => {
    const updateCustomer = vi.fn().mockResolvedValue({ id: 'cust-1' })
    mockMutations({ update: updateCustomer })

    render(
      <MemoryRouter>
        <CustomerDialog
          open={true}
          onOpenChange={vi.fn()}
          customer={{ id: 'cust-1', type: 'COMPANY', company_name: 'Muster GmbH', first_name: 'Max', last_name: 'Muster', ...ADDRESS } as never}
        />
      </MemoryRouter>,
    )
    fireEvent.change(screen.getByLabelText(deCustomers.dialog.companyName), { target: { value: '  ' } })

    expect(screen.getByRole('button', { name: deCustomers.dialog.saveChanges })).toBeDisabled()
    expect(screen.getByText(/^Pflichtfelder fehlen: /).textContent).toContain(deCustomers.dialog.companyName)
    expect(updateCustomer).not.toHaveBeenCalled()
  })

  it('clears the e-mail of an existing customer with null when the field is emptied', async () => {
    const updateCustomer = vi.fn().mockResolvedValue({ id: 'cust-1' })
    mockMutations({ update: updateCustomer })

    render(
      <MemoryRouter>
        <CustomerDialog
          open={true}
          onOpenChange={vi.fn()}
          customer={{ id: 'cust-1', type: 'PRIVATE', first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.test', contact_email_ok: true, ...ADDRESS } as never}
        />
      </MemoryRouter>,
    )
    fireEvent.change(screen.getByLabelText(deCustomers.dialog.email), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: deCustomers.dialog.saveChanges }))

    await waitFor(() => expect(updateCustomer).toHaveBeenCalled())
    expect(updateCustomer.mock.calls[0][0].data).toMatchObject({ email: null, contact_email_ok: false })
  })

  it('closes an untouched edit without asking and asks after a change', async () => {
    mockMutations({})
    const onOpenChange = vi.fn()
    render(
      <MemoryRouter>
        <CustomerDialog
          open={true}
          onOpenChange={onOpenChange}
          customer={{ id: 'cust-1', type: 'PRIVATE', first_name: 'Ada', last_name: 'Lovelace', title: null, email: null, ...ADDRESS } as never}
        />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: deCustomers.dialog.cancel }))
    expect(onOpenChange).toHaveBeenCalledWith(false)

    onOpenChange.mockClear()
    fireEvent.change(screen.getByLabelText(deCustomers.dialog.firstName), { target: { value: 'Grace' } })
    fireEvent.click(screen.getByRole('button', { name: deCustomers.dialog.cancel }))
    expect(await screen.findByRole('alertdialog', { name: deCommon.discardChanges.title })).toBeInTheDocument()
    expect(onOpenChange).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: deCommon.discardChanges.confirm }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(screen.getByLabelText(deCustomers.dialog.firstName)).toHaveValue('Ada')
  })

  it('marks the e-mail field when the API refuses it, instead of only a generic toast', async () => {
    const refused = Object.assign(new Error('Failed to create customer'), {
      status: 400,
      data: { statusCode: 400, message: ['email must be an email'], code: 'HTTP_400' },
    })
    const createCustomer = vi.fn().mockRejectedValue(refused)
    mockMutations({ create: createCustomer })

    render(
      <MemoryRouter>
        <CustomerDialog open={true} onOpenChange={vi.fn()} />
      </MemoryRouter>,
    )
    fillNames()
    fireEvent.change(screen.getByLabelText(deCustomers.dialog.email), { target: { value: 'ada@example.test' } })
    fireEvent.click(screen.getByRole('button', { name: deCustomers.dialog.createCustomer }))

    expect(await screen.findByText(deCustomers.dialog.errors.email)).toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalledWith(deCustomers.dialog.saveFailed)
  })

  it('names the existing customer at the e-mail field and links it when the e-mail is taken (Enter path)', async () => {
    const taken = Object.assign(new Error('conflict'), {
      status: 409,
      data: { statusCode: 409, code: 'CUSTOMER_EMAIL_TAKEN', existingCustomerId: 'c-1', existingCustomerName: 'Max Mustermann' },
    })
    mockMutations({ create: vi.fn().mockRejectedValue(taken) })

    render(
      <MemoryRouter>
        <CustomerDialog open={true} onOpenChange={vi.fn()} withOpen />
      </MemoryRouter>,
    )
    fillNames()
    fireEvent.change(screen.getByLabelText(deCustomers.dialog.email), { target: { value: 'max@example.at' } })
    fireEvent.submit(screen.getByLabelText(deCustomers.dialog.email).closest('form') as HTMLFormElement)

    expect(await screen.findByText('Diese E-Mail gehört bereits zu Max Mustermann.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: deCustomers.dialog.openExisting })).toHaveAttribute('href', '/customers/c-1')
    expect(screen.getByLabelText(deCustomers.dialog.email)).toHaveValue('max@example.at')
    expect(toast.error).not.toHaveBeenCalledWith(deCustomers.dialog.saveFailed)
  })

  it('drops the existing-customer link when the dialog is closed and reopened', async () => {
    const taken = Object.assign(new Error('conflict'), {
      status: 409,
      data: { statusCode: 409, code: 'CUSTOMER_EMAIL_TAKEN', existingCustomerId: 'c-1', existingCustomerName: 'Max Mustermann' },
    })
    mockMutations({ create: vi.fn().mockRejectedValue(taken) })

    function Harness() {
      const [open, setOpen] = useState(true)
      return (
        <MemoryRouter>
          <button onClick={() => setOpen(true)}>reopen</button>
          <CustomerDialog open={open} onOpenChange={setOpen} />
        </MemoryRouter>
      )
    }
    render(<Harness />)
    fillNames()
    fireEvent.change(screen.getByLabelText(deCustomers.dialog.email), { target: { value: 'max@example.at' } })
    fireEvent.submit(screen.getByLabelText(deCustomers.dialog.email).closest('form') as HTMLFormElement)
    expect(await screen.findByRole('link', { name: deCustomers.dialog.openExisting })).toBeInTheDocument()

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    fireEvent.click(await screen.findByRole('button', { name: deCommon.discardChanges.confirm }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    fireEvent.click(screen.getByText('reopen'))

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: deCustomers.dialog.openExisting })).not.toBeInTheDocument()
  })

  it('marks the UID field for CUSTOMER_VAT_ID_INVALID instead of the generic toast', async () => {
    const invalid = Object.assign(new Error('bad'), {
      status: 400,
      data: { statusCode: 400, code: 'CUSTOMER_VAT_ID_INVALID', field: 'vat_id' },
    })
    mockMutations({ create: vi.fn().mockRejectedValue(invalid) })

    render(
      <MemoryRouter>
        <CustomerDialog open={true} onOpenChange={vi.fn()} initialValues={{ type: 'COMPANY', company_name: 'Firma', vat_id: 'ATU123', ...ADDRESS }} />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: deCustomers.dialog.createCustomer }))

    expect(await screen.findByText(/Die UID ist ungültig/)).toBeInTheDocument()
    expect(screen.getByLabelText(deCustomers.dialog.vatId)).toHaveValue('ATU123')
    expect(toast.error).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalledWith(deCustomers.dialog.saveFailed)
  })

  it('shows one short message in the dialog for an error that names no field', async () => {
    mockMutations({ create: vi.fn().mockRejectedValue(new Error('offline')) })

    render(
      <MemoryRouter>
        <CustomerDialog open={true} onOpenChange={vi.fn()} />
      </MemoryRouter>,
    )
    fillNames()
    fireEvent.click(screen.getByRole('button', { name: deCustomers.dialog.createCustomer }))

    expect(await screen.findByRole('alert')).toHaveTextContent(deCustomers.dialog.saveFailed)
    expect(screen.getByLabelText(deCustomers.dialog.lastName)).toHaveValue('Lovelace')
  })
})

describe('CustomerDialog field caps (AUT-732)', () => {
  const CAPPED_LABELS: ReadonlyArray<readonly [field: keyof typeof CUSTOMER_FIELD_MAX_LENGTH, label: string]> = [
    ['company_name', deCustomers.dialog.companyName],
    ['vat_id', deCustomers.dialog.vatId],
    ['first_name', deCustomers.dialog.firstName],
    ['last_name', deCustomers.dialog.lastName],
    ['email', deCustomers.dialog.email],
    ['phone', deCustomers.dialog.phone],
    ['address_street', deCustomers.dialog.street],
    ['address_city', deCustomers.dialog.city],
    ['address_zip', deCustomers.dialog.zip],
    ['address_country', deCustomers.dialog.country],
  ]

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(customersApi.useCreateCustomer).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof customersApi.useCreateCustomer>)
    vi.mocked(customersApi.useUpdateCustomer).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof customersApi.useUpdateCustomer>)
  })

  afterEach(() => {
    cleanup()
  })

  it('caps every field at the length the API refuses beyond', () => {
    render(
      <MemoryRouter>
        <CustomerDialog
          open={true}
          onOpenChange={vi.fn()}
          customer={{ id: 'cust-1', type: 'COMPANY' } as never}
        />
      </MemoryRouter>,
    )

    for (const [field, label] of CAPPED_LABELS) {
      expect(screen.getByLabelText(label)).toHaveAttribute(
        'maxLength',
        String(CUSTOMER_FIELD_MAX_LENGTH[field]),
      )
    }
  })
})

describe('CustomerDialog payment terms (AUT-1170)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    cleanup()
  })

  function renderEdit(updateCustomer: ReturnType<typeof vi.fn>) {
    vi.mocked(customersApi.useCreateCustomer).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof customersApi.useCreateCustomer>)
    vi.mocked(customersApi.useUpdateCustomer).mockReturnValue({
      mutateAsync: updateCustomer,
      isPending: false,
    } as unknown as ReturnType<typeof customersApi.useUpdateCustomer>)
    render(
      <MemoryRouter>
        <CustomerDialog
          open={true}
          onOpenChange={vi.fn()}
          customer={
            {
              id: 'cust-1',
              type: 'PRIVATE',
              first_name: 'Ada',
              last_name: 'Lovelace',
              ...ADDRESS,
              payment_terms_days: 30,
              payment_terms_text: 'Netto 30',
            } as never
          }
        />
      </MemoryRouter>,
    )
  }

  it('shows the stored terms and sends the changed values', async () => {
    const updateCustomer = vi.fn().mockResolvedValue({ id: 'cust-1' })
    renderEdit(updateCustomer)

    const days = screen.getByLabelText(deCustomers.dialog.paymentTerms.days) as HTMLInputElement
    expect(days.value).toBe('30')
    fireEvent.change(days, { target: { value: '0' } })
    fireEvent.change(screen.getByLabelText(deCustomers.dialog.paymentTerms.text), { target: { value: 'Sofort' } })
    fireEvent.click(screen.getByRole('button', { name: deCustomers.dialog.saveChanges }))

    await waitFor(() => expect(updateCustomer).toHaveBeenCalled())
    expect(updateCustomer.mock.calls[0][0].data).toMatchObject({ payment_terms_days: 0, payment_terms_text: 'Sofort' })
  })

  it('clears the terms with null when the fields are emptied', async () => {
    const updateCustomer = vi.fn().mockResolvedValue({ id: 'cust-1' })
    renderEdit(updateCustomer)

    fireEvent.change(screen.getByLabelText(deCustomers.dialog.paymentTerms.days), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText(deCustomers.dialog.paymentTerms.text), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: deCustomers.dialog.saveChanges }))

    await waitFor(() => expect(updateCustomer).toHaveBeenCalled())
    expect(updateCustomer.mock.calls[0][0].data).toMatchObject({ payment_terms_days: null, payment_terms_text: null })
  })

  it('refuses a negative or fractional number with a field error and sends nothing', async () => {
    const updateCustomer = vi.fn().mockResolvedValue({ id: 'cust-1' })
    renderEdit(updateCustomer)
    const days = screen.getByLabelText(deCustomers.dialog.paymentTerms.days)

    fireEvent.change(days, { target: { value: '-1' } })
    fireEvent.click(screen.getByRole('button', { name: deCustomers.dialog.saveChanges }))
    expect(await screen.findByText(deCustomers.dialog.paymentTerms.errors.range.replace('{{max}}', '365'))).toBeTruthy()

    fireEvent.change(days, { target: { value: '2.5' } })
    fireEvent.click(screen.getByRole('button', { name: deCustomers.dialog.saveChanges }))
    expect(await screen.findByText(deCustomers.dialog.paymentTerms.errors.integer)).toBeTruthy()
    expect(updateCustomer).not.toHaveBeenCalled()
  })
})

describe('CustomerDialog salutation fields (AUT-1168)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    cleanup()
  })

  const existing = {
    id: 'cust-1',
    type: 'PRIVATE',
    first_name: 'Max',
    last_name: 'Muster',
    ...ADDRESS,
    salutation: 'MR',
    title: 'Dr.',
    title_suffix: 'BSc',
    letter_salutation: null,
  } as unknown as Customer

  function mockUpdate() {
    const updateCustomer = vi.fn().mockResolvedValue({})
    vi.mocked(customersApi.useCreateCustomer).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof customersApi.useCreateCustomer>)
    vi.mocked(customersApi.useUpdateCustomer).mockReturnValue({
      mutateAsync: updateCustomer,
      isPending: false,
    } as unknown as ReturnType<typeof customersApi.useUpdateCustomer>)
    return updateCustomer
  }

  it('prefills the stored fields and sends the edited title and greeting', async () => {
    const updateCustomer = mockUpdate()
    render(
      <MemoryRouter>
        <CustomerDialog open customer={existing} onOpenChange={vi.fn()} />
      </MemoryRouter>,
    )

    expect((screen.getByLabelText(deCustomers.salutation.title) as HTMLInputElement).value).toBe('Dr.')
    expect((screen.getByLabelText(deCustomers.salutation.titleSuffix) as HTMLInputElement).value).toBe('BSc')
    fireEvent.change(screen.getByLabelText(deCustomers.salutation.title), { target: { value: 'Prof.' } })
    fireEvent.change(screen.getByLabelText(deCustomers.salutation.letterSalutation), {
      target: { value: 'Lieber Max' },
    })
    fireEvent.click(screen.getByRole('button', { name: deCustomers.dialog.saveChanges }))

    await waitFor(() => expect(updateCustomer).toHaveBeenCalled())
    expect(updateCustomer.mock.calls[0][0]).toMatchObject({
      id: 'cust-1',
      data: { salutation: 'MR', title: 'Prof.', title_suffix: 'BSc', letter_salutation: 'Lieber Max' },
    })
  })

  it('hides the personal fields for a company', () => {
    mockUpdate()
    render(
      <MemoryRouter>
        <CustomerDialog
          open
          customer={{ ...existing, type: 'COMPANY', company_name: 'Muster GmbH' }}
          onOpenChange={vi.fn()}
        />
      </MemoryRouter>,
    )
    expect(screen.queryByLabelText(deCustomers.salutation.title)).toBeNull()
    expect(screen.queryByLabelText(deCustomers.salutation.letterSalutation)).toBeNull()
  })
})

describe('CustomerDialog create and open (AUT-1241)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    cleanup()
  })

  function setup(create: ReturnType<typeof vi.fn>, onOpenChange = vi.fn()) {
    vi.mocked(customersApi.useCreateCustomer).mockReturnValue({
      mutateAsync: create,
      isPending: false,
    } as unknown as ReturnType<typeof customersApi.useCreateCustomer>)
    vi.mocked(customersApi.useUpdateCustomer).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof customersApi.useUpdateCustomer>)
    render(
      <MemoryRouter>
        <CustomerDialog open={true} onOpenChange={onOpenChange} withOpen />
      </MemoryRouter>,
    )
    fireEvent.change(screen.getByLabelText(deCustomers.dialog.lastName), { target: { value: 'Pendler' } })
    fillRequiredCustomerFields()
    return { onOpenChange }
  }

  it('offers both buttons and makes "create and open" the default submit', () => {
    setup(vi.fn())
    expect(screen.getByRole('button', { name: deCustomers.dialog.createCustomer })).toHaveAttribute('type', 'button')
    expect(screen.getByRole('button', { name: deCustomers.dialog.createAndOpen })).toHaveAttribute('type', 'submit')
  })

  it('both buttons wait for the server and keep the dialog and all input open on a refusal (AUT-2469)', async () => {
    const create = vi.fn().mockRejectedValue(Object.assign(new Error('boom'), { status: 500, data: { statusCode: 500, message: 'boom' } }))
    const { onOpenChange } = setup(create)
    for (const name of [deCustomers.dialog.createCustomer, deCustomers.dialog.createAndOpen]) {
      fireEvent.click(screen.getByRole('button', { name }))
      expect(await screen.findByRole('alert')).toBeInTheDocument()
    }
    expect(create).toHaveBeenCalledTimes(2)
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
    expect(screen.getByLabelText(deCustomers.dialog.lastName)).toHaveValue('Pendler')
  })

  it('blocks an invalid e-mail and phone before any request, for both buttons (AUT-2469)', async () => {
    const create = vi.fn()
    setup(create)
    fireEvent.change(screen.getByLabelText(deCustomers.dialog.email), { target: { value: 'kein-email' } })
    fireEvent.change(screen.getByLabelText(deCustomers.dialog.phone), { target: { value: 'abc' } })
    for (const name of [deCustomers.dialog.createCustomer, deCustomers.dialog.createAndOpen]) {
      fireEvent.click(screen.getByRole('button', { name }))
      expect(await screen.findByText(deCustomers.dialog.errors.email)).toBeInTheDocument()
      expect(screen.getByText(deCustomers.dialog.errors.phone)).toBeInTheDocument()
    }
    fireEvent.change(screen.getByLabelText(deCustomers.dialog.phone), { target: { value: '123' } })
    fireEvent.click(screen.getByRole('button', { name: deCustomers.dialog.createCustomer }))
    expect(await screen.findByText(deCustomers.dialog.errors.phone)).toBeInTheDocument()
    expect(create).not.toHaveBeenCalled()
  })
})
