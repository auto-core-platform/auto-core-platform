import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import de from '../../../../../locales/de/common.json'
import en from '../../../../../locales/en/common.json'
import { EInvoiceRecipientCard } from './EInvoiceRecipientCard'
import { EInvoiceSellerCard } from './EInvoiceSellerCard'
import { InvoiceEInvoiceCard } from './InvoiceEInvoiceCard'

registerGermanUiForTests()

const fetchJsonWithAuth = vi.hoisted(() => vi.fn())
const allowed = vi.hoisted(() => ({ value: true }))
vi.mock('@/api/api-error', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/api-error')>()),
  fetchJsonWithAuth: (...args: unknown[]) => fetchJsonWithAuth(...args),
}))
vi.mock('@/access/access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/access/access')>()),
  can: () => allowed.value,
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => ({ ready: true }) }))
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => ({ ready: true }) }))

const copy = de.eInvoice

function renderWith(ui: React.ReactElement, path = '/settings/finance') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
  return {
    ...view,
    rerenderWith: (next: React.ReactElement) =>
      view.rerender(
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={[path]}>{next}</MemoryRouter>
        </QueryClientProvider>,
      ),
  }
}

const seller = (overrides: Record<string, unknown> = {}) => ({
  entitled: true,
  enabled: false,
  profile_codes: ['XRECHNUNG_CII_3_0'],
  seller_contact_name: null,
  electronic_address: null,
  electronic_address_scheme: null,
  payment_means_code: '58',
  missing_fields: ['seller_contact_name', 'iban'],
  missing_gates: [],
  ...overrides,
})

const sentBody = () => {
  const call = fetchJsonWithAuth.mock.calls.find((args) => (args[2] as RequestInit | undefined)?.method)
  return JSON.parse((call![2] as RequestInit).body as string) as Record<string, unknown>
}

afterEach(() => {
  cleanup()
  fetchJsonWithAuth.mockReset()
  allowed.value = true
})

describe('EInvoiceSellerCard (AUT-4292)', () => {
  it('lists the missing seller details and saves the corrected contact without switching on', async () => {
    fetchJsonWithAuth.mockResolvedValue(seller())
    renderWith(<EInvoiceSellerCard legalEntityId="le-1" />)
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.fields.iban)
    expect(screen.getByRole('alert')).toHaveTextContent(copy.fields.seller_contact_name)

    fireEvent.change(screen.getByLabelText(copy.fields.seller_contact_name), { target: { value: 'Erika' } })
    fireEvent.click(screen.getByRole('button', { name: copy.save }))

    await waitFor(() => expect(sentBody()).toMatchObject({ seller_contact_name: 'Erika', enabled: false }))
  })

  it.each([
    ['incomplete', {}, copy.activation.incomplete],
    ['without evidence', { missing_fields: [], missing_gates: ['G2_BUNDLE'] }, copy.activation.noEvidence],
    ['without a format', { profile_codes: [] }, copy.activation.noProfile],
  ])('blocks activation of a seller %s and says why', async (_name, overrides, reason) => {
    fetchJsonWithAuth.mockResolvedValue(seller(overrides))
    renderWith(<EInvoiceSellerCard legalEntityId="le-1" />, '/settings/finance?action=finance.eInvoiceActivation')
    expect(await screen.findByRole('button', { name: copy.activation.on })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(reason)
  })

  it('activates a complete seller after the confirmation', async () => {
    fetchJsonWithAuth.mockResolvedValue(seller({ missing_fields: [] }))
    renderWith(<EInvoiceSellerCard legalEntityId="le-1" />)
    fireEvent.click(await screen.findByRole('button', { name: copy.activation.action }))
    fireEvent.click(screen.getByRole('button', { name: copy.activation.on }))
    await waitFor(() => expect(sentBody()).toMatchObject({ enabled: true }))
  })

  it('stays hidden for a company without entitlement and for a role without the right', async () => {
    fetchJsonWithAuth.mockResolvedValue(seller({ entitled: false }))
    renderWith(<EInvoiceSellerCard legalEntityId="le-1" />)
    await waitFor(() => expect(fetchJsonWithAuth).toHaveBeenCalled())
    expect(screen.queryByTestId('e-invoice-seller')).not.toBeInTheDocument()
    cleanup()
    allowed.value = false
    fetchJsonWithAuth.mockResolvedValue(seller())
    renderWith(<EInvoiceSellerCard legalEntityId="le-1" />)
    expect(screen.queryByTestId('e-invoice-seller')).not.toBeInTheDocument()
  })

  it('has every text in English too', () => {
    const keys = (value: object): string[] =>
      Object.entries(value).flatMap(([key, child]) =>
        typeof child === 'string' ? [key] : keys(child as object).map((sub) => `${key}.${sub}`),
      )
    expect(keys(en.eInvoice)).toEqual(keys(de.eInvoice))
  })
})

describe('EInvoiceRecipientCard (AUT-4292)', () => {
  const list = { available: true, sellers: [{ id: 'le-1', name: 'A' }], recipients: [] }

  it('requires the recipient type and saves it with the buyer reference', async () => {
    fetchJsonWithAuth.mockResolvedValue(list)
    renderWith(<EInvoiceRecipientCard customerId="c-1" />)
    expect(await screen.findByRole('button', { name: copy.save })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(copy.recipient.typeMissing)

    fireEvent.change(screen.getByLabelText(copy.fields.customer_type), { target: { value: 'B2G' } })
    fireEvent.change(screen.getByLabelText(copy.fields.buyer_reference), { target: { value: 'LW-1' } })
    fireEvent.click(screen.getByRole('button', { name: copy.save }))

    await waitFor(() =>
      expect(sentBody()).toMatchObject({ legal_entity_id: 'le-1', customer_type: 'B2G', buyer_reference: 'LW-1' }),
    )
  })

  it('is read-only without customer.update and hidden while no company uses e-invoicing', async () => {
    allowed.value = false
    fetchJsonWithAuth.mockResolvedValue(list)
    renderWith(<EInvoiceRecipientCard customerId="c-1" />)
    await screen.findByTestId('e-invoice-recipient')
    expect(screen.queryByRole('button', { name: copy.save })).not.toBeInTheDocument()
    cleanup()
    fetchJsonWithAuth.mockResolvedValue({ ...list, available: false })
    renderWith(<EInvoiceRecipientCard customerId="c-1" />)
    await waitFor(() => expect(fetchJsonWithAuth).toHaveBeenCalledTimes(2))
    expect(screen.queryByTestId('e-invoice-recipient')).not.toBeInTheDocument()
  })
})

describe('InvoiceEInvoiceCard (AUT-4292)', () => {
  const empty = {
    e_invoice_profile: null,
    electronic_address: null,
    electronic_address_scheme: null,
    buyer_reference: null,
    purchase_order_reference: null,
  }
  const preview = (buyerReference: string | null) => ({
    relevant: true,
    customer_type: buyerReference ? 'B2B' : null,
    overrides: { ...empty, purchase_order_reference: 'PO-7' },
    defaults: { ...empty, buyer_reference: buyerReference },
  })

  it('updates the preview when the recipient changes and keeps the typed references', async () => {
    fetchJsonWithAuth.mockImplementation((url: string) =>
      Promise.resolve(preview(url.includes('c-2') ? 'LW-2' : 'LW-1')),
    )
    const view = renderWith(<InvoiceEInvoiceCard invoiceId="i-1" customerId="c-1" />)
    const reference = await screen.findByLabelText(copy.fields.buyer_reference)
    expect(reference).toHaveAttribute('placeholder', 'Vom Kunden: LW-1')
    fireEvent.change(screen.getByLabelText(copy.fields.purchase_order_reference), { target: { value: 'PO-8' } })

    view.rerenderWith(<InvoiceEInvoiceCard invoiceId="i-1" customerId="c-2" />)

    await waitFor(() => expect(reference).toHaveAttribute('placeholder', 'Vom Kunden: LW-2'))
    expect(screen.getByLabelText(copy.fields.purchase_order_reference)).toHaveValue('PO-8')
  })

  it('stays hidden where nobody uses e-invoicing', async () => {
    fetchJsonWithAuth.mockResolvedValue({ ...preview(null), relevant: false })
    renderWith(<InvoiceEInvoiceCard invoiceId="i-1" customerId="c-1" />)
    await waitFor(() => expect(fetchJsonWithAuth).toHaveBeenCalled())
    expect(screen.queryByTestId('invoice-e-invoice')).not.toBeInTheDocument()
  })
})
