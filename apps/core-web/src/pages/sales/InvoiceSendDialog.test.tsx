import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import type { Invoice } from '@/api/types'
import type { InvoiceDeliveries } from '@/api/invoice-deliveries'
import { changeUiLanguage } from '@/lib/i18n'
import { InvoiceSendDialog } from './InvoiceSendDialog'
import { InvoiceDeliveryCard } from './InvoiceDeliveryCard'
import { useInvoiceSend } from './use-invoice-send'

const fetchMock = vi.fn()
const updateCustomer = vi.fn().mockResolvedValue({})
let role: FixtureRole = 'OWNER'

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: (...args: unknown[]) => fetchMock(...args),
}))
vi.mock('@/api/customers', () => ({ useUpdateCustomer: () => ({ mutateAsync: updateCustomer }) }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role) }))

const invoice = { id: 'inv-1', status: 'ISSUED', invoice_number: 'RE-1', customer_id: 'cust-1' } as Invoice

const draft = { recipientEmail: 'ada@example.com', message: 'Guten Tag', attachmentName: 'RE-1.pdf', eInvoice: false }
let deliveries: InvoiceDeliveries

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const posts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')
const sentBody = (index = 0) => JSON.parse(posts()[index][1].body as string)
const keyOf = (index: number) => posts()[index][1].headers['Idempotency-Key'] as string

function renderWithQuery(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>)
}

const openDialog = (onClose = vi.fn()) => {
  renderWithQuery(<InvoiceSendDialog invoice={invoice} access={accessForRole(role)} open onClose={onClose} />)
  return onClose
}

beforeEach(async () => {
  await changeUiLanguage('de')
  role = 'OWNER'
  deliveries = { deliveries: [], draft }
  updateCustomer.mockClear()
  fetchMock.mockReset().mockImplementation(async (_url: string, init?: RequestInit) =>
    init?.method === 'POST' ? json({ id: 'd-1' }, 201) : json(deliveries),
  )
})

afterEach(cleanup)

describe('InvoiceSendDialog (AUT-3332)', () => {
  it('sends to the billed customer with the shown text and attachment, then closes', async () => {
    const onClose = openDialog()

    expect(await screen.findByLabelText('E-Mail')).toHaveValue('ada@example.com')
    expect(screen.getByText('Anhang: RE-1.pdf')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Senden' }))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(posts()).toHaveLength(1)
    expect(posts()[0][0]).toBe('/api/invoices/inv-1/deliveries')
    expect(sentBody()).toEqual({ channel: 'EMAIL', recipientEmail: 'ada@example.com', message: 'Guten Tag' })
    expect(keyOf(0)).toBeTruthy()
    expect(updateCustomer).not.toHaveBeenCalled()
  })

  it('sends only once on a double click', async () => {
    openDialog()
    const button = await screen.findByRole('button', { name: 'Senden' })

    fireEvent.click(button, { detail: 1 })
    fireEvent.click(button, { detail: 2 })

    await waitFor(() => expect(posts().length).toBeGreaterThan(0))
    expect(posts()).toHaveLength(1)
  })

  it('stays pending while the address is saved, so no second e-mail leaves', async () => {
    deliveries = { deliveries: [], draft: { ...draft, recipientEmail: null } }
    let saved!: () => void
    updateCustomer.mockImplementationOnce(() => new Promise<void>((resolve) => (saved = resolve)))
    const onClose = openDialog()
    fireEvent.change(await screen.findByLabelText('E-Mail'), { target: { value: 'new@example.com' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Beim Kunden speichern' }))
    const button = screen.getByRole('button', { name: 'Senden' })

    fireEvent.click(button)
    await waitFor(() => expect(updateCustomer).toHaveBeenCalled())
    fireEvent.click(button)
    fireEvent.click(screen.getByRole('button', { name: 'Ausgedruckt übergeben' }))

    expect(button).toBeDisabled()
    saved()
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(posts()).toHaveLength(1)
  })

  it('starts from the saved address when it is opened again', async () => {
    deliveries = { deliveries: [], draft: { ...draft, recipientEmail: null } }
    updateCustomer.mockImplementationOnce(async () => {
      deliveries = { deliveries: [], draft: { ...draft, recipientEmail: 'new@example.com' } }
    })
    // The app keeps read data for minutes, so the reopened dialog must not rely on it.
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300_000 } } })
    const onClose = vi.fn()
    const dialog = (open: boolean) => (
      <QueryClientProvider client={client}>
        <InvoiceSendDialog invoice={invoice} access={accessForRole(role)} open={open} onClose={onClose} />
      </QueryClientProvider>
    )
    const view = render(dialog(true))
    fireEvent.change(await screen.findByLabelText('E-Mail'), { target: { value: 'new@example.com' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Beim Kunden speichern' }))
    fireEvent.click(screen.getByRole('button', { name: 'Senden' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())

    view.rerender(dialog(false))
    await waitFor(() => expect(screen.queryByLabelText('E-Mail')).not.toBeInTheDocument())
    view.rerender(dialog(true))

    expect(await screen.findByLabelText('E-Mail')).toHaveValue('new@example.com')
    expect(screen.queryByRole('checkbox', { name: 'Beim Kunden speichern' })).not.toBeInTheDocument()
  })

  it('keeps the key when the same request is repeated after a lost response', async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method !== 'POST') return json(deliveries)
      throw new TypeError('network')
    })
    openDialog()
    const button = await screen.findByRole('button', { name: 'Senden' })

    fireEvent.click(button)
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)

    await waitFor(() => expect(posts()).toHaveLength(2))
    expect(keyOf(1)).toBe(keyOf(0))
  })

  it('takes a new key after an unconfirmed send', async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST' ? json({ code: 'INVOICE_DELIVERY_UNCONFIRMED' }, 409) : json(deliveries),
    )
    openDialog()
    const button = await screen.findByRole('button', { name: 'Senden' })

    fireEvent.click(button)
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)

    await waitFor(() => expect(posts()).toHaveLength(2))
    expect(keyOf(1)).not.toBe(keyOf(0))
  })

  it('without an e-mail says why it is disabled, sends the typed address and saves it to the customer', async () => {
    deliveries = { deliveries: [], draft: { ...draft, recipientEmail: null } }
    openDialog()

    const button = await screen.findByRole('button', { name: 'Senden' })
    expect(button).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Gültige E-Mail-Adresse eingeben')
    fireEvent.change(screen.getByLabelText('E-Mail'), { target: { value: 'neu@example.com' } })
    fireEvent.click(screen.getByLabelText('Beim Kunden speichern'))
    fireEvent.click(button)

    await waitFor(() => expect(updateCustomer).toHaveBeenCalledWith({ id: 'cust-1', data: { email: 'neu@example.com' } }))
    expect(sentBody()).toMatchObject({ recipientEmail: 'neu@example.com' })
  })

  it('does not offer to save the address to someone who may not change customers', async () => {
    role = 'ACCOUNTING'
    deliveries = { deliveries: [], draft: { ...draft, recipientEmail: null } }
    openDialog()

    await screen.findByLabelText('E-Mail')
    expect(screen.queryByLabelText('Beim Kunden speichern')).not.toBeInTheDocument()
  })

  it('records "handed over" without an e-mail address', async () => {
    deliveries = { deliveries: [], draft: { ...draft, recipientEmail: null } }
    const onClose = openDialog()

    fireEvent.click(await screen.findByRole('button', { name: 'Ausgedruckt übergeben' }))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(sentBody()).toEqual({ channel: 'HANDED_OVER' })
  })

  it('sends an e-invoice not as plain e-mail but still records a handover', async () => {
    deliveries = { deliveries: [], draft: { ...draft, eInvoice: true } }
    openDialog()

    expect(await screen.findByRole('button', { name: 'Senden' })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Bitte als E-Rechnung senden')
    expect(screen.getByRole('button', { name: 'Ausgedruckt übergeben' })).toBeEnabled()
  })

  it('shows an error with a reload when the recipient cannot be loaded', async () => {
    fetchMock.mockImplementation(async () => json({}, 500))
    openDialog()

    expect(await screen.findByRole('alert')).toHaveTextContent('Versandverlauf nicht geladen')
    expect(screen.getByRole('button', { name: 'Erneut laden' })).toBeInTheDocument()
  })

  it('reads in English', async () => {
    await changeUiLanguage('en')
    openDialog()

    expect(await screen.findByRole('button', { name: 'Send' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Handed over on paper' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Send invoice RE-1' })).toBeInTheDocument()
  })
})

describe('InvoiceDeliveryCard (AUT-3332)', () => {
  const entry = { id: 'd-1', channel: 'EMAIL', state: 'SENT', recipientEmail: 'ada@example.com', createdAt: '2026-01-15T10:00:00.000Z', createdByName: 'Sam Berger' } as const

  it('lists when, to whom and by whom it was sent or handed over', async () => {
    deliveries = {
      draft,
      deliveries: [
        entry,
        { ...entry, id: 'd-2', channel: 'HANDED_OVER', recipientEmail: null, createdByName: null },
        { ...entry, id: 'd-3', state: 'UNCONFIRMED' },
      ],
    }
    renderWithQuery(<InvoiceDeliveryCard invoice={invoice} />)

    const rows = await screen.findAllByRole('listitem')
    expect(rows[0]).toHaveTextContent(/^Gesendet am 15\.01\.2026.* an ada@example\.com von Sam Berger$/)
    expect(rows[1]).toHaveTextContent(/^Ausgedruckt übergeben am 15\.01\.2026[^a-z]*$/)
    expect(rows[2]).toHaveTextContent(/^Versand unbestätigt am/)
  })

  it('says that it was not sent yet', async () => {
    renderWithQuery(<InvoiceDeliveryCard invoice={invoice} />)

    expect(await screen.findByText('Noch nicht gesendet')).toBeInTheDocument()
  })

  it('renders nothing for a draft', () => {
    renderWithQuery(<InvoiceDeliveryCard invoice={{ ...invoice, status: 'DRAFT' }} />)

    expect(screen.queryByTestId('invoice-delivery-history')).not.toBeInTheDocument()
  })
})

function SendOffer({ status }: { status: Invoice['status'] }) {
  const send = useInvoiceSend({ ...invoice, status }, accessForRole(role))
  return <p>{send.offered ? send.action.label : 'nicht angeboten'}</p>
}

describe('useInvoiceSend (AUT-3332)', () => {
  it('offers "send", and "send again" after an e-mail', async () => {
    renderWithQuery(<SendOffer status="ISSUED" />)
    expect(screen.getByText('Senden')).toBeInTheDocument()
    cleanup()

    deliveries = { draft, deliveries: [{ id: 'd-1', channel: 'EMAIL', state: 'SENT', recipientEmail: null, createdAt: '2026-01-15T10:00:00.000Z', createdByName: null }] }
    renderWithQuery(<SendOffer status="PAID" />)
    expect(await screen.findByText('Erneut senden')).toBeInTheDocument()
  })

  it.each([
    ['a mechanic', 'TECH', 'ISSUED'],
    ['a draft', 'OWNER', 'DRAFT'],
    ['a cancelled invoice', 'OWNER', 'CANCELLED'],
  ] as const)('does not offer it to or for %s', (_case, activeRole, status) => {
    role = activeRole
    renderWithQuery(<SendOffer status={status} />)

    expect(screen.getByText('nicht angeboten')).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
