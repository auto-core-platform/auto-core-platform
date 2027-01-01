import { accessForRole } from '@/access/test-access'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { toast } from 'sonner'
import { MemoryRouter } from 'react-router-dom'
import * as customersApi from '@/api/customers'
import { findCustomersByEmail } from '@/api/customer-duplicates'
import { CUSTOMER_FIELD_MAX_LENGTH, type CustomerField } from '@/constants/field-limits'
import { deCustomers } from '@/test/de-customers'
import enCustomers from '../../../../../locales/en/customers.json'
import deCommon from '../../../../../locales/de/common.json'
import errorsDe from '../../../../../locales/de/errors.json'
import { CustomerContactCard } from './CustomerContactCard'

vi.mock('@/api/customers')
const newAddress = vi.hoisted(() => ({ pending: [] as { purpose: string; channel: string; company_name: string }[], failed: false, confirm: vi.fn() }))
vi.mock('@/api/customer-consent', () => ({
  useNewAddressConsent: () => ({ data: newAddress.failed ? undefined : { pending: newAddress.pending }, isError: newAddress.failed }),
  useConfirmNewAddressConsent: () => ({ mutateAsync: newAddress.confirm, isPending: false }),
}))
vi.mock('@/api/customer-duplicates', () => ({ findCustomersByEmail: vi.fn() }))
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
  },
}))
const signedIn = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'ACCOUNTING' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(signedIn.role) }))
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ data: { customFieldsEnabled: false } }),
}))
const tyreSummary = vi.hoisted(() => ({ hidden: false }))
vi.mock('@/features/tyre-storage/TyreSetsSummary', () => ({
  TyreSetsSummary: () =>
    tyreSummary.hidden ? null : (
      <div data-testid='tyre-sets'>
        <span>Winterreifen Satz 1</span>
      </div>
    ),
}))

const CUSTOMER = {
  id: 'cust-1',
  type: 'COMPANY',
  legacy_ids: [],
  company_name: 'Acme GmbH',
  first_name: 'Max',
  last_name: 'Muster',
  email: 'max@example.test',
  phone: '+43 660 1234567',
  vat_id: 'ATU12345678',
  address_street: 'Hauptstrasse 1',
  address_zip: '1010',
  address_city: 'Wien',
  address_country: 'AT',
}

/** aria key and capped field of every inline-editable entry on the card. */
const EDITABLE_FIELDS = [
  ['companyName', 'company_name'],
  ['contactFirstName', 'first_name'],
  ['contactLastName', 'last_name'],
  ['email', 'email'],
  ['phone', 'phone'],
  ['street', 'address_street'],
  ['zip', 'address_zip'],
  ['city', 'address_city'],
  ['country', 'address_country'],
  ['vatId', 'vat_id'],
] as const satisfies ReadonlyArray<
  readonly [keyof typeof deCustomers.detail.aria, CustomerField]
>

/** The phone editor opens through the address bar, so the card needs a router. */
const renderCard = (ui: ReactElement) => render(ui, { wrapper: MemoryRouter })

const editLabel = (field: string) => deCommon.contactValue.editContact.replace('{{field}}', field)

function mockUpdate(result: { mutateAsync: ReturnType<typeof vi.fn> }) {
  vi.mocked(customersApi.useUpdateCustomer).mockReturnValue({
    mutateAsync: result.mutateAsync,
    isPending: false,
  } as never)
}

describe('CustomerContactCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    tyreSummary.hidden = false
    newAddress.pending = []
    newAddress.failed = false
    newAddress.confirm.mockResolvedValue({ recorded: 1 })
    signedIn.role = 'ADMIN'
    vi.mocked(findCustomersByEmail).mockResolvedValue([])
    mockUpdate({ mutateAsync: vi.fn().mockResolvedValue({ id: 'cust-1' }) })
    vi.mocked(customersApi.useUpdateCustomerPaymentTerms).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
  })

  afterEach(() => {
    cleanup()
  })

  it('renders phone and e-mail as tel:/mailto: links and opens no editor on click', () => {
    renderCard(<CustomerContactCard customer={CUSTOMER as never} />)

    const phone = screen.getByRole('link', { name: /\+43 660 1234567/ })
    expect(phone).toHaveAttribute('href', 'tel:+436601234567')
    expect(screen.getByRole('link', { name: /max@example.test/ })).toHaveAttribute('href', 'mailto:max@example.test')

    fireEvent.click(phone)
    expect(screen.queryByLabelText(deCustomers.detail.aria.phone)).not.toBeInTheDocument()
  })

  it('edits the phone only through the explicit edit button', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ id: 'cust-1' })
    mockUpdate({ mutateAsync })
    renderCard(<CustomerContactCard customer={CUSTOMER as never} />)

    fireEvent.click(
      screen.getByRole('button', { name: editLabel(deCustomers.detail.aria.phone) }),
    )
    const input = screen.getByLabelText(deCustomers.detail.aria.phone)
    fireEvent.change(input, { target: { value: '+43 1 5550000' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'cust-1', data: { phone: '+43 1 5550000' }, seen: expect.any(Object) }))
  })

  it('WHEN a used e-mail is saved THEN there is no error and the other customer is named and linked (AUT-4311)', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ id: 'cust-1' })
    mockUpdate({ mutateAsync })
    vi.mocked(findCustomersByEmail).mockImplementation(async (email) =>
      email === 'familie@example.test'
        ? [{ id: 'cust-9', display_name: 'Eva Muster', phone: null, vat_id: null, match_reasons: ['email'] }]
        : [],
    )
    const card = (email: string) => (
      <MemoryRouter>
        <CustomerContactCard customer={{ ...CUSTOMER, email } as never} />
      </MemoryRouter>
    )
    const { rerender } = render(card(CUSTOMER.email))

    fireEvent.click(screen.getByRole('button', { name: editLabel(deCustomers.detail.aria.email) }))
    const input = screen.getByLabelText(deCustomers.detail.aria.email)
    fireEvent.change(input, { target: { value: 'familie@example.test' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({ id: 'cust-1', data: { email: 'familie@example.test' }, seen: expect.any(Object) }),
    )
    rerender(card('familie@example.test'))

    const link = await screen.findByRole('link', { name: 'Adresse schon bei Eva Muster' })
    expect(link).toHaveAttribute('href', '/customers/cust-9')
    expect(findCustomersByEmail).toHaveBeenLastCalledWith('familie@example.test', 'cust-1')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('marks an empty Ort as needed for orders and the card as incomplete, and saves the empty value (AUT-2711)', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ id: 'cust-1' })
    mockUpdate({ mutateAsync })
    const { rerender } = renderCard(<CustomerContactCard customer={CUSTOMER as never} />)
    expect(screen.queryByTestId('customer-address-incomplete')).not.toBeInTheDocument()
    expect(screen.queryByText(deCustomers.detail.neededForOrders)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Wien' }))
    const input = screen.getByLabelText(deCustomers.detail.aria.city)
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'cust-1', data: { address_city: '' }, seen: expect.any(Object) }))

    rerender(<CustomerContactCard customer={{ ...CUSTOMER, address_city: '' } as never} />)
    expect(screen.getByTestId('address_city-needed-for-orders')).toHaveTextContent(deCustomers.detail.neededForOrders)
    expect(screen.getByTestId('customer-address-incomplete')).toHaveTextContent(deCustomers.detail.addressIncomplete)
    expect(screen.queryByTestId('address_zip-needed-for-orders')).not.toBeInTheDocument()
  })

  it('shows a hint at every empty address field', () => {
    renderCard(<CustomerContactCard customer={{ ...CUSTOMER, address_street: null, address_zip: ' ', address_city: null } as never} />)

    expect(screen.getAllByText(deCustomers.detail.neededForOrders)).toHaveLength(3)
    expect(screen.getByTestId('customer-address-incomplete')).toBeInTheDocument()
  })

  it('keeps the address directly after the contact data and the tyre section behind the address (AUT-2467)', () => {
    renderCard(
      <CustomerContactCard
        customer={{ ...CUSTOMER, address_street: '', address_zip: '', address_city: '' } as never}
      />,
    )

    const tyre = screen.getByTestId('tyre-sets')
    expect(within(tyre).getByText('Winterreifen Satz 1')).toBeInTheDocument()
    const follows = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    const phone = screen.getByRole('link', { name: /\+43 660 1234567/ })
    for (const empty of [
      deCustomers.detail.empty.street,
      deCustomers.detail.empty.zip,
      deCustomers.detail.empty.city,
    ]) {
      const prompt = screen.getByRole('button', { name: empty })
      expect(follows(phone, prompt)).toBe(true)
      expect(follows(prompt, tyre)).toBe(true)
    }
  })

  it('leaves the address/UID block followed directly by the bill-to field when the tyre section is hidden (AUT-2467)', () => {
    tyreSummary.hidden = true
    renderCard(<CustomerContactCard customer={CUSTOMER as never} />)

    expect(screen.queryByTestId('tyre-sets')).not.toBeInTheDocument()
    const uid = screen.getByText(CUSTOMER.vat_id)
    const billTo = screen.getByText(deCustomers.billTo.label)
    expect(uid.compareDocumentPosition(billTo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows the add prompt for an empty phone', () => {
    renderCard(<CustomerContactCard customer={{ ...CUSTOMER, phone: '' } as never} />)

    expect(screen.queryByRole('link', { name: /Anrufen/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: deCustomers.detail.empty.phone })).toBeInTheDocument()
  })

  it('caps every editable field at the length the API accepts', () => {
    renderCard(<CustomerContactCard customer={CUSTOMER as never} />)

    for (const [ariaKey, field] of EDITABLE_FIELDS) {
      const label = deCustomers.detail.aria[ariaKey]
      const trigger =
        field === 'email' || field === 'phone'
          ? screen.getByRole('button', { name: editLabel(label) })
          : screen.getByRole('button', { name: field === 'address_country' ? 'Österreich' : CUSTOMER[field] })
      fireEvent.click(trigger)
      expect(screen.getByLabelText(label)).toHaveAttribute(
        'maxLength',
        String(CUSTOMER_FIELD_MAX_LENGTH[field]),
      )
      fireEvent.keyDown(screen.getByLabelText(label), { key: 'Escape' })
    }
  })

  it('refuses to clear the last name at the field, without a request, toast or retry marker', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ id: 'cust-1' })
    mockUpdate({ mutateAsync })
    renderCard(<CustomerContactCard customer={{ ...CUSTOMER, type: 'PRIVATE', first_name: '', last_name: 'Kombi' } as never} />)

    fireEvent.click(screen.getByRole('button', { name: 'Kombi' }))
    const input = screen.getByLabelText(deCustomers.detail.aria.lastName)
    fireEvent.change(input, { target: { value: ' ' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(await screen.findByRole('alert')).toHaveTextContent(deCustomers.dialog.errors.namesRequired)
    expect(mutateAsync).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: /Erneut/ })).not.toBeInTheDocument()
  })

  it('refuses to clear the first name of a private customer at the field, without a request', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ id: 'cust-1' })
    mockUpdate({ mutateAsync })
    renderCard(<CustomerContactCard customer={{ ...CUSTOMER, type: 'PRIVATE', first_name: 'Klaus', last_name: 'Kombi' } as never} />)

    fireEvent.click(screen.getByRole('button', { name: 'Klaus' }))
    const input = screen.getByLabelText(deCustomers.detail.aria.firstName)
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(await screen.findByRole('alert')).toHaveTextContent(deCustomers.dialog.errors.namesRequired)
    expect(mutateAsync).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('requires the company name for a company', async () => {
    const mutateAsync = vi.fn()
    mockUpdate({ mutateAsync })
    renderCard(<CustomerContactCard customer={CUSTOMER as never} />)

    fireEvent.click(screen.getByRole('button', { name: 'Acme GmbH' }))
    const input = screen.getByLabelText(deCustomers.detail.aria.companyName)
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(await screen.findByRole('alert')).toHaveTextContent(deCustomers.dialog.errors.companyNameRequired)
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('reports a refused edit in German, not with the API text', async () => {
    mockUpdate({ mutateAsync: vi.fn().mockRejectedValue(new Error('Failed to update customer')) })

    renderCard(<CustomerContactCard customer={CUSTOMER as never} />)
    fireEvent.click(screen.getByRole('button', { name: 'Wien' }))
    const city = screen.getByLabelText(deCustomers.detail.aria.city)
    fireEvent.change(city, { target: { value: 'Bratislava' } })
    fireEvent.keyDown(city, { key: 'Enter' })

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(toast.error).toHaveBeenCalledWith(deCustomers.detail.updateFailed)
    expect(toast.error).not.toHaveBeenCalledWith('Failed to update customer')
  })

  describe('optimistic edit rejection (ADR-0036 R1)', () => {
    const MARKER = 'Acme GmbH: Ort nicht gespeichert, vorheriger Wert wiederhergestellt.'

    async function editCity(value: string) {
      fireEvent.click(screen.getByRole('button', { name: 'Wien' }))
      const city = screen.getByLabelText(deCustomers.detail.aria.city)
      fireEvent.change(city, { target: { value } })
      fireEvent.keyDown(city, { key: 'Enter' })
    }

    // Scenario 2: the editor closes at once; a rejection leaves a marker that names the record and the field.
    it('closes the editor at once and keeps a marker with the record and field until dismissed', async () => {
      mockUpdate({ mutateAsync: vi.fn().mockRejectedValue(new Error('Failed to update customer')) })
      renderCard(<CustomerContactCard customer={CUSTOMER as never} />)

      await editCity('Bratislava')

      expect(await screen.findByRole('alert')).toHaveTextContent(MARKER)
      expect(screen.queryByLabelText(deCustomers.detail.aria.city)).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: deCommon.dataTable.loading.dismiss }))
      expect(screen.queryByText(MARKER)).not.toBeInTheDocument()
    })

    // Retry is safe for a PATCH: it sends the same field and value again and clears the marker when it succeeds.
    it('retries the rejected value from the marker', async () => {
      const mutateAsync = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue({ id: 'cust-1' })
      mockUpdate({ mutateAsync })
      renderCard(<CustomerContactCard customer={CUSTOMER as never} />)

      await editCity('Bratislava')
      fireEvent.click(await screen.findByRole('button', { name: deCommon.dataTable.loading.retry }))

      await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(2))
      expect(mutateAsync).toHaveBeenLastCalledWith({ id: 'cust-1', data: { address_city: 'Bratislava' }, seen: expect.any(Object) })
      await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    })

    // Scenario 3: HTTP 403 shows the permission error, not the generic fallback.
    it('shows the permission message when the server answers 403', async () => {
      mockUpdate({
        mutateAsync: vi.fn().mockRejectedValue(Object.assign(new Error('Forbidden resource'), { status: 403 })),
      })
      renderCard(<CustomerContactCard customer={CUSTOMER as never} />)

      await editCity('Bratislava')

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(errorsDe.codes.HTTP_403))
      expect(toast.error).not.toHaveBeenCalledWith(deCustomers.detail.updateFailed)
    })

    // The e-mail change resets the consent flag on the server, so it is not optimistic: the editor waits and no marker shows.
    it('keeps the editor open and shows no marker while a server-confirmed e-mail edit is rejected', async () => {
      mockUpdate({ mutateAsync: vi.fn().mockRejectedValue(new Error('Failed to update customer')) })
      renderCard(<CustomerContactCard customer={CUSTOMER as never} />)

      fireEvent.click(
        screen.getByRole('button', { name: editLabel(deCustomers.detail.aria.email) }),
      )
      const email = screen.getByLabelText(deCustomers.detail.aria.email)
      fireEvent.change(email, { target: { value: 'new@example.test' } })
      fireEvent.keyDown(email, { key: 'Enter' })

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deCustomers.detail.updateFailed))
      expect(screen.getByLabelText(deCustomers.detail.aria.email)).toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })
  })

  describe('inline refusals with a specific code (AUT-2371)', () => {
    const apiError = (status: number, data: Record<string, unknown>) => Object.assign(new Error('Failed'), { status, data })

    async function saveEmail(error: unknown, value: string) {
      const mutateAsync = vi.fn().mockRejectedValue(error)
      mockUpdate({ mutateAsync })
      render(<MemoryRouter><CustomerContactCard customer={CUSTOMER as never} /></MemoryRouter>)
      fireEvent.click(screen.getByRole('button', { name: editLabel(deCustomers.detail.aria.email) }))
      const email = screen.getByLabelText(deCustomers.detail.aria.email)
      fireEvent.change(email, { target: { value } })
      fireEvent.keyDown(email, { key: 'Enter' })
      await screen.findByRole('alert')
      return mutateAsync
    }

    it('shows a German text at the e-mail field for a 400 on email, without the generic toast', async () => {
      const mutateAsync = await saveEmail(
        apiError(400, { statusCode: 400, message: ['email must be an email'], error: 'Bad Request' }),
        'kaputt',
      )

      expect(screen.getByRole('alert')).toHaveTextContent(deCustomers.dialog.errors.email)
      expect(screen.getByLabelText(deCustomers.detail.aria.email)).toHaveValue('kaputt')
      expect(mutateAsync).toHaveBeenCalledTimes(1)
      expect(toast.error).not.toHaveBeenCalled()
    })

    it('shows the UID text at the tax-id field for CUSTOMER_VAT_ID_INVALID and keeps the editor open', async () => {
      const mutateAsync = vi
        .fn()
        .mockRejectedValue(apiError(400, { code: 'CUSTOMER_VAT_ID_INVALID', message: 'vat_id is not valid', field: 'vat_id' }))
      mockUpdate({ mutateAsync })
      render(<MemoryRouter><CustomerContactCard customer={CUSTOMER as never} /></MemoryRouter>)

      fireEvent.click(screen.getByRole('button', { name: CUSTOMER.vat_id }))
      const input = screen.getByLabelText(deCustomers.detail.aria.vatId)
      fireEvent.change(input, { target: { value: '123' } })
      fireEvent.keyDown(input, { key: 'Enter' })

      expect(await screen.findByRole('alert')).toHaveTextContent(errorsDe.codes.CUSTOMER_VAT_ID_INVALID)
      expect(screen.getByLabelText(deCustomers.detail.aria.vatId)).toHaveValue('123')
      expect(mutateAsync).toHaveBeenCalledTimes(1)
      expect(toast.error).not.toHaveBeenCalled()
    })

    it('still toasts the generic failure for a refusal without a specific code', async () => {
      mockUpdate({ mutateAsync: vi.fn().mockRejectedValue(apiError(500, { message: 'boom' })) })
      render(<MemoryRouter><CustomerContactCard customer={CUSTOMER as never} /></MemoryRouter>)
      fireEvent.click(screen.getByRole('button', { name: editLabel(deCustomers.detail.aria.email) }))
      const email = screen.getByLabelText(deCustomers.detail.aria.email)
      fireEvent.change(email, { target: { value: 'x@example.test' } })
      fireEvent.keyDown(email, { key: 'Enter' })

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deCustomers.detail.updateFailed))
      expect(toast.error).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })
  })

  describe('address block and ZIP/country refusals (AUT-2828)', () => {
    const refusal = (data: Record<string, unknown>) => Object.assign(new Error('Failed'), { status: 400, data })
    const zipIssue = { field: 'address_zip', code: 'invalid_zip' }
    const countryIssue = { field: 'address_country', code: 'invalid_zip_for_country' }
    const fieldLabel = (label: string) => screen.getByLabelText(label, { exact: true })

    function openBlock(mutateAsync: ReturnType<typeof vi.fn>) {
      mockUpdate({ mutateAsync })
      render(<MemoryRouter><CustomerContactCard customer={CUSTOMER as never} /></MemoryRouter>)
      fireEvent.click(screen.getByTestId('customer-address-block-open'))
    }

    it.each([
      {
        name: 'a country the ZIP does not fit',
        edits: { country: 'DE' },
        error: refusal({ code: 'CUSTOMER_VALIDATION_FAILED', field_issues: [zipIssue, countryIssue] }),
        reasons: [['country', 'PLZ 1010 passt nicht zu Deutschland (5 Ziffern)']],
      },
      {
        name: 'an unknown country code',
        edits: { country: 'XX' },
        error: refusal({ code: 'CUSTOMER_VALIDATION_FAILED', field_issues: [{ field: 'address_country', code: 'invalid_country' }] }),
        reasons: [['country', deCustomers.dialog.errors.invalid]],
      },
    ] as const)('names the reason at the field of the block for $name and keeps the input', async ({ edits, error, reasons }) => {
      openBlock(vi.fn().mockRejectedValue(error))
      const labels = deCustomers.detail.fields as Record<string, string>
      for (const [key, value] of Object.entries(edits)) fireEvent.change(fieldLabel(labels[key]), { target: { value } })
      fireEvent.click(screen.getByRole('button', { name: deCustomers.detail.addressBlock.save }))

      for (const [key, text] of reasons) {
        await waitFor(() => expect(fieldLabel(labels[key])).toHaveAccessibleDescription(text))
      }
      for (const [key, value] of Object.entries(edits)) expect(fieldLabel(labels[key])).toHaveValue(value)
      expect(toast.error).not.toHaveBeenCalled()
    })

    it('still toasts a connection failure of the block without a field reason', async () => {
      openBlock(vi.fn().mockRejectedValue(new Error('Failed to fetch')))
      fireEvent.change(fieldLabel(deCustomers.detail.fields.city), { target: { value: 'Graz' } })
      fireEvent.click(screen.getByRole('button', { name: deCustomers.detail.addressBlock.save }))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deCustomers.detail.updateFailed))
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })
  })

  it('shows the collective invoice setting only when the API sends it, also to accounting (AUT-4526)', () => {
    signedIn.role = 'ACCOUNTING'
    vi.mocked(customersApi.useUpdateCustomerCollectiveBilling).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
    const { rerender } = renderCard(<CustomerContactCard customer={CUSTOMER as never} />)
    expect(screen.queryByText(deCustomers.collectiveBilling.label)).not.toBeInTheDocument()

    rerender(<CustomerContactCard customer={{ ...CUSTOMER, counter_collective_billing: false } as never} />)
    expect(screen.getByRole('checkbox', { name: deCustomers.collectiveBilling.label })).toBeEnabled()
  })

  it('labels every contact and address value and shows the country as a name (AUT-2676)', () => {
    renderCard(<CustomerContactCard customer={CUSTOMER as never} />)

    for (const label of [
      deCustomers.detail.fields.email,
      deCustomers.detail.fields.phone,
      deCustomers.detail.fields.street,
      deCustomers.detail.fields.zip,
      deCustomers.detail.fields.city,
      deCustomers.detail.fields.country,
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
    expect(screen.getByRole('button', { name: 'Österreich' })).toBeInTheDocument()
    expect(screen.queryByText('AT')).not.toBeInTheDocument()
  })

  describe('e-mail confirmation next to the address (AUT-2834)', () => {
    const copy = deCustomers.detail.emailConfirmation
    const card = (overrides: Record<string, unknown>) => <CustomerContactCard customer={{ ...CUSTOMER, ...overrides } as never} />

    it('has every text in DE and EN', () => {
      const en = enCustomers.detail.emailConfirmation
      expect(Object.keys(en)).toEqual(Object.keys(copy))
      expect(Object.values(en).every(Boolean)).toBe(true)
    })

    it.each([
      { stored: false, name: copy.confirm, sent: true },
      { stored: true, name: copy.confirmed, sent: false },
    ])('shows the state $stored and changes it to $sent with one click', async ({ stored, name, sent }) => {
      const mutateAsync = vi.fn().mockResolvedValue({ id: 'cust-1' })
      mockUpdate({ mutateAsync })
      renderCard(card({ contact_email_ok: stored }))

      const box = screen.getByRole('checkbox', { name })
      expect(box).toHaveAttribute('aria-checked', String(stored))
      fireEvent.click(box)

      expect(mutateAsync).toHaveBeenCalledWith({ id: 'cust-1', data: { contact_email_ok: sent }, seen: expect.any(Object) })
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(deCustomers.detail.updated))
    })

    it('asks again when the address changes and the server withdrew the confirmation', () => {
      const { rerender } = renderCard(card({ contact_email_ok: true }))
      rerender(card({ email: 'neu@example.test', contact_email_ok: false }))

      expect(screen.getByRole('checkbox', { name: copy.confirmNew })).toHaveAttribute('aria-checked', 'false')
    })

    it('asks right after the first address is entered', () => {
      const { rerender } = renderCard(card({ email: null, contact_email_ok: false }))
      expect(screen.queryByTestId('customer-email-confirmation')).not.toBeInTheDocument()
      rerender(card({ email: 'neu@example.test', contact_email_ok: false }))

      expect(screen.getByRole('checkbox', { name: copy.confirmNew })).toBeInTheDocument()
    })

    it('keeps the stored state and reports a refused save', async () => {
      mockUpdate({ mutateAsync: vi.fn().mockRejectedValue(new Error('Failed to fetch')) })
      renderCard(card({ contact_email_ok: false }))
      fireEvent.click(screen.getByRole('checkbox', { name: copy.confirm }))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deCustomers.detail.updateFailed))
      expect(screen.getByRole('checkbox', { name: copy.confirm })).toHaveAttribute('aria-checked', 'false')
    })

    it.each([
      { stored: true, text: copy.confirmed },
      { stored: false, text: copy.unconfirmed },
    ])('shows a role without write access only the state $stored', ({ stored, text }) => {
      signedIn.role = 'ACCOUNTING'
      renderCard(card({ contact_email_ok: stored }))

      expect(screen.getByTestId('customer-email-confirmation')).toHaveTextContent(text)
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    })
  })
})

describe('CustomerContactCard: several numbers (AUT-4905)', () => {
  const WORK = { phone: '0316 555123', kind: 'WORK', note: 'ab 17 Uhr' }
  const plain = { phone: CUSTOMER.phone, kind: null, note: null }
  const withNumbers = (...phone_numbers: object[]) => ({ ...CUSTOMER, phone_numbers }) as never
  const inlineEdit = () => screen.queryByRole('button', { name: editLabel(deCustomers.detail.aria.phone) })

  beforeEach(() => {
    vi.clearAllMocks()
    signedIn.role = 'ADMIN'
    newAddress.pending = []
    vi.mocked(findCustomersByEmail).mockResolvedValue([])
    mockUpdate({ mutateAsync: vi.fn().mockResolvedValue({ id: 'cust-1' }) })
  })
  afterEach(cleanup)

  it('shows the preferred number first and the others as call links with kind and note', () => {
    renderCard(<CustomerContactCard customer={withNumbers({ ...plain, kind: 'MOBILE' }, WORK)} />)

    const calls = screen.getAllByRole('link', { name: new RegExp(deCommon.contactValue.callLabel) })
    expect(calls.map((link) => link.getAttribute('href'))).toEqual(['tel:+436601234567', 'tel:0316555123'])
    expect(screen.getByText('Mobil')).toBeInTheDocument()
    expect(screen.getByTestId('customer-further-phones')).toHaveTextContent('Arbeit, ab 17 Uhr')
  })

  it.each([
    { title: 'one plain number', numbers: [plain], inline: true },
    { title: 'one number with a kind', numbers: [{ ...plain, kind: 'MOBILE' }], inline: false },
    { title: 'one number with a note', numbers: [{ ...plain, note: 'Partner' }], inline: false },
    { title: 'several numbers', numbers: [plain, WORK], inline: false },
  ])('edits $title inline: $inline; the dialog is always offered', ({ numbers, inline }) => {
    renderCard(<CustomerContactCard customer={withNumbers(...numbers)} />)

    expect(inlineEdit() !== null).toBe(inline)
    expect(screen.getByRole('button', { name: deCustomers.phones.action })).toBeEnabled()
  })

  it('shows all numbers but no way to change them without customer.update', () => {
    signedIn.role = 'ACCOUNTING'
    renderCard(<CustomerContactCard customer={withNumbers(plain, WORK)} />)

    expect(screen.getByTestId('customer-further-phones')).toHaveTextContent(WORK.phone)
    expect(screen.queryByRole('button', { name: deCustomers.phones.action })).not.toBeInTheDocument()
  })

  it('asks about consent when the dialog saved another preferred number, not for a kind', async () => {
    newAddress.pending = [{ purpose: 'SERVICE_REMINDER', channel: 'PHONE', company_name: 'Demo GmbH' }]
    renderCard(<CustomerContactCard customer={withNumbers(plain, WORK)} />)
    const save = () => fireEvent.click(screen.getByRole('button', { name: deCommon.actions.save }))

    fireEvent.click(screen.getByRole('button', { name: deCustomers.phones.action }))
    fireEvent.change(screen.getAllByLabelText(deCommon.customerPhones.kindLabel)[0], { target: { value: 'MOBILE' } })
    save()
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()

    fireEvent.click(await screen.findByRole('button', { name: deCustomers.phones.action }))
    fireEvent.click(screen.getAllByRole('radio')[1])
    save()
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(WORK.phone)
  })
})

describe('CustomerContactCard of a company without a contact person (AUT-2994)', () => {
  const lonely = { ...CUSTOMER, first_name: '', last_name: '' }
  const firstNameEdit = () => screen.queryByRole('button', { name: deCustomers.detail.empty.firstName })

  beforeEach(() => {
    vi.clearAllMocks()
    signedIn.role = 'ADMIN'
    vi.mocked(findCustomersByEmail).mockResolvedValue([])
    mockUpdate({ mutateAsync: vi.fn().mockResolvedValue({ id: 'cust-1' }) })
  })
  afterEach(cleanup)

  it('says so, and opens the name fields with the first one focused on request', async () => {
    renderCard(<CustomerContactCard customer={lonely as never} />)
    expect(screen.getByText(deCustomers.detail.noContactPerson)).toBeInTheDocument()
    expect(firstNameEdit()).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: deCustomers.detail.addContactPerson }))

    expect(screen.queryByText(deCustomers.detail.noContactPerson)).not.toBeInTheDocument()
    await waitFor(() => expect(firstNameEdit()).toHaveFocus())
  })

  it('offers nothing to add without customer.update', () => {
    signedIn.role = 'ACCOUNTING'
    renderCard(<CustomerContactCard customer={lonely as never} />)
    expect(screen.getByText(deCustomers.detail.noContactPerson)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deCustomers.detail.addContactPerson })).not.toBeInTheDocument()
  })

  it('keeps a real contact person', () => {
    renderCard(<CustomerContactCard customer={CUSTOMER as never} />)
    expect(screen.queryByText(deCustomers.detail.noContactPerson)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Max' })).toBeInTheDocument()
  })
})

describe('CustomerContactCard — consent for a new address (AUT-4700)', () => {
  const text = deCustomers.consent.newAddress
  const PENDING = { purpose: 'SERVICE_REMINDER', channel: 'EMAIL', company_name: 'Demo GmbH' }

  beforeEach(() => {
    vi.clearAllMocks()
    signedIn.role = 'ADMIN'
    newAddress.pending = [PENDING]
    newAddress.failed = false
    newAddress.confirm.mockResolvedValue({ recorded: 1 })
    vi.mocked(findCustomersByEmail).mockResolvedValue([])
    mockUpdate({ mutateAsync: vi.fn().mockResolvedValue({ id: 'cust-1' }) })
    vi.mocked(customersApi.useUpdateCustomerPaymentTerms).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
  })

  afterEach(() => cleanup())

  function changeContact(field: 'email' | 'phone', value: string) {
    render(
      <MemoryRouter>
        <CustomerContactCard customer={CUSTOMER as never} />
      </MemoryRouter>,
    )
    const label = deCustomers.detail.aria[field]
    fireEvent.click(screen.getByRole('button', { name: editLabel(label) }))
    const input = screen.getByLabelText(label)
    fireEvent.change(input, { target: { value } })
    fireEvent.keyDown(input, { key: 'Enter' })
  }

  it('asks after a changed e-mail address and records the agreement', async () => {
    changeContact('email', 'neu@example.test')

    const dialog = await screen.findByRole('alertdialog', { name: text.title.email })
    expect(dialog).toHaveTextContent('neu@example.test')
    expect(dialog).toHaveTextContent('Demo GmbH')
    fireEvent.click(within(dialog).getByRole('button', { name: text.agree }))

    await waitFor(() => expect(newAddress.confirm).toHaveBeenCalledWith({ field: 'email', address: 'neu@example.test' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  })

  it('records nothing when the answer is no', async () => {
    changeContact('phone', '+43 664 7654321')

    const dialog = await screen.findByRole('alertdialog', { name: text.title.phone })
    fireEvent.click(within(dialog).getByRole('button', { name: text.decline }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(newAddress.confirm).not.toHaveBeenCalled()
  })

  it('keeps the question open when saving the agreement fails', async () => {
    newAddress.confirm.mockRejectedValue(new Error('offline'))
    changeContact('email', 'neu@example.test')

    fireEvent.click(await screen.findByRole('button', { name: text.agree }))

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
  })

  it('asks nothing when no earlier consent is affected', async () => {
    newAddress.pending = []
    changeContact('email', 'neu@example.test')

    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('says so when the consents cannot be read', async () => {
    newAddress.failed = true
    changeContact('email', 'neu@example.test')

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(text.loadFailed))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })
})
