import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeUiLanguage, ensureNamespaceLoaded } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import { stripLazyNamespacesForTest } from '@/test/lazy-namespace-test-helpers'
import errors from '../../../../../locales/de/errors.json'
import de from '../../../../../locales/de/sales.json'
import en from '../../../../../locales/en/sales.json'
import { useCancelSalesOrder } from '@/api/sales-orders'
import { useCancelVehicleSale, useVehicleSale } from '@/api/vehicle-stock'
import { useDownPaymentCancel } from './down-payment-cancel'
import { DownPaymentsCard } from './DownPaymentsCard'

registerGermanUiForTests()

function useCancelOrder() {
  const { mutate } = useCancelSalesOrder()
  return () => mutate({ orderId: 'order-1', reason: 'Abgesagt' })
}

function useCancelSale() {
  const { mutate } = useCancelVehicleSale()
  return () => mutate({ id: 'sale-1', reason: 'Abgesagt' })
}

const fetchWithAuth = vi.hoisted(() => vi.fn())
const granted = vi.hoisted(() => ({ value: true }))
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: (...args: unknown[]) => fetchWithAuth(...args),
}))
vi.mock('@/access/access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/access/access')>()),
  can: () => granted.value,
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => ({ ready: true }) }))
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => ({ ready: true }) }))

const copy = de.downPayments

const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

const payment = (overrides: Record<string, unknown> = {}) => ({
  id: 'dp-1',
  invoiceId: 'invoice-1',
  number: 'RE-1',
  date: '2026-01-05',
  net: '1250.00',
  tax: '250.00',
  gross: '1500.00',
  status: 'OPEN',
  deductedOnNumber: null,
  ...overrides,
})

/** GET answers with `items`, POST with `created`. */
function serve(items: unknown[], created: Response = respond(payment(), 201)) {
  fetchWithAuth.mockImplementation((_url: string, init?: RequestInit) =>
    Promise.resolve(init?.method === 'POST' ? created.clone() : respond({ items })),
  )
}

const sentBody = () => {
  const call = fetchWithAuth.mock.calls.find((args) => (args[1] as RequestInit | undefined)?.method === 'POST')
  return JSON.parse((call![1] as RequestInit).body as string) as Record<string, unknown>
}

function renderCard(props: Partial<React.ComponentProps<typeof DownPaymentsCard>> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <DownPaymentsCard source={{ salesOrderId: 'order-1' }} canRequest {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const openDialog = async () => {
  fireEvent.click(await screen.findByRole('button', { name: copy.request }))
  return screen.findByRole('dialog')
}

afterEach(() => {
  cleanup()
  fetchWithAuth.mockReset()
  granted.value = true
})

describe('DownPaymentsCard (AUT-3338)', () => {
  it('lists net, VAT and gross of each down payment and says what to do with an open one', async () => {
    serve([payment(), payment({ id: 'dp-2', number: 'RE-2', status: 'DEDUCTED', deductedOnNumber: 'RE-9' })])
    renderCard()

    expect(await screen.findByRole('link', { name: 'RE-1' })).toBeInTheDocument()
    expect(screen.getByText('Abgezogen auf RE-9')).toBeInTheDocument()
    expect(screen.getByText(copy.openHint)).toBeInTheDocument()
    expect(screen.getAllByText(/1\.500,00.*1\.250,00.*250,00/)).toHaveLength(2)
  })

  it.each([
    ['amount', copy.amount, '1500,00', { salesOrderId: 'order-1', amount: 1500 }],
    ['percent', copy.percent, '37,5', { salesOrderId: 'order-1', percent: 37.5 }],
  ])('asks for a down payment by %s', async (_name, label, value, body) => {
    serve([])
    renderCard()
    await screen.findByText(copy.empty)
    await openDialog()
    const submit = screen.getByRole('button', { name: copy.create })
    expect(submit).toBeDisabled()
    expect(screen.getByText(copy.reason)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(label), { target: { value } })
    fireEvent.click(submit)

    await waitFor(() => expect(sentBody()).toEqual(body))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('takes over the reservation deposit when both fields stay empty', async () => {
    serve([])
    renderCard({ source: { vehicleSaleId: 'sale-1' }, heldDeposit: '1000.00' })
    await openDialog()

    fireEvent.click(screen.getByRole('button', { name: copy.takeDeposit }))

    await waitFor(() => expect(sentBody()).toEqual({ vehicleSaleId: 'sale-1' }))
  })

  it('keeps the dialog open and shows why the server refused', async () => {
    serve([], respond({ code: 'DOWN_PAYMENT_EXCEEDS_TOTAL', message: 'too high' }, 422))
    renderCard()
    await openDialog()

    fireEvent.change(screen.getByLabelText(copy.amount), { target: { value: '9000' } })
    fireEvent.click(screen.getByRole('button', { name: copy.create }))

    expect(await screen.findByRole('alert')).toHaveTextContent(errors.codes.DOWN_PAYMENT_EXCEEDS_TOTAL)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('reads the sale again after the deposit was taken over, so cancelling does not ask twice (AUT-4689)', async () => {
    let held = true
    fetchWithAuth.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        held = false
        return Promise.resolve(respond(payment(), 201))
      }
      if (url.startsWith('/api/vehicle-sales/')) return Promise.resolve(respond({ reservation_deposit_held: held }))
      return Promise.resolve(respond({ items: [] }))
    })
    const Sale = () => <p>deposit held: {String(useVehicleSale('sale-1').data?.reservation_deposit_held)}</p>
    // The app's default: without an invalidation the mounted page would keep the sale for minutes.
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300_000 } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <DownPaymentsCard source={{ vehicleSaleId: 'sale-1' }} canRequest heldDeposit="1000.00" />
          <Sale />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(await screen.findByText('deposit held: true')).toBeInTheDocument()
    await openDialog()

    fireEvent.click(screen.getByRole('button', { name: copy.takeDeposit }))

    expect(await screen.findByText('deposit held: false')).toBeInTheDocument()
  })

  it.each([
    ['sales order', useCancelOrder, { salesOrderId: 'order-1' }],
    ['vehicle sale', useCancelSale, { vehicleSaleId: 'sale-1' }],
  ])('shows the down payment as cancelled after the %s was cancelled (AUT-4689)', async (_name, useCancel, source) => {
    let status = 'PAID'
    fetchWithAuth.mockImplementation((_url: string, init?: RequestInit) => {
      if (init?.method !== 'POST') return Promise.resolve(respond({ items: [payment({ status })] }))
      status = 'CANCELLED'
      return Promise.resolve(respond({ id: 'sale-1' }))
    })
    const Cancel = () => {
      const cancel = useCancel()
      return <button onClick={cancel}>cancel-order</button>
    }
    // The app's default: without an invalidation the mounted card would keep its rows for minutes.
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300_000 } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <DownPaymentsCard source={source} canRequest={false} />
          <Cancel />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(await screen.findByText(copy.status.PAID)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'cancel-order' }))

    expect(await screen.findByText(copy.status.CANCELLED)).toBeInTheDocument()
  })

  it('keeps the button disabled and says why when the order takes none (AUT-4790)', async () => {
    serve([])
    renderCard({ blockedReason: copy.taxFree })

    const button = await screen.findByRole('button', { name: copy.request })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription(copy.taxFree)
  })

  it('says so when the list cannot be loaded', async () => {
    fetchWithAuth.mockResolvedValue(respond({}, 500))
    renderCard()

    expect(await screen.findByRole('alert')).not.toBeEmptyDOMElement()
    expect(screen.queryByText(copy.empty)).not.toBeInTheDocument()
  })

  it('stays away when nothing was asked for and the order can take none', async () => {
    serve([])
    renderCard({ canRequest: false })

    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByTestId('down-payments')).not.toBeInTheDocument())
  })

  it('shows nothing and asks nothing without the right to read invoices', () => {
    granted.value = false
    renderCard()

    expect(screen.queryByTestId('down-payments')).not.toBeInTheDocument()
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })
})

function CancelField() {
  return <>{useDownPaymentCancel({ vehicleSaleId: 'sale-1' }).field}</>
}

describe.each([
  ['de', de.downPayments],
  ['en', en.downPayments],
] as const)('down payment texts on a route without the sales namespace (AUT-4730, %s)', (language, texts) => {
  beforeEach(async () => {
    await changeUiLanguage(language)
    stripLazyNamespacesForTest()
  })

  afterEach(async () => {
    await ensureNamespaceLoaded('sales')
    await changeUiLanguage('de')
  })

  it('shows the card and the request dialog with their texts, never a raw key', async () => {
    serve([])
    renderCard()

    expect(document.body.textContent).not.toContain('downPayments.')
    expect(await screen.findByText(texts.title)).toBeInTheDocument()
    expect(await screen.findByText(texts.empty)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: texts.request }))
    const dialog = await screen.findByRole('dialog', { name: texts.request })

    expect(within(dialog).getByLabelText(texts.amount)).toBeInTheDocument()
    expect(within(dialog).getByLabelText(texts.percent)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: texts.create })).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('downPayments.')
  })

  it('shows the decision of the cancel dialog with its texts', async () => {
    serve([payment({ status: 'PAID', received: '1500.00' })])
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <CancelField />
      </QueryClientProvider>,
    )

    expect(await screen.findByLabelText(texts.cancel.options.PAY_BACK)).toBeInTheDocument()
    expect(screen.getByLabelText(texts.cancel.options.KEEP_AS_CREDIT)).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('downPayments.')
  })
})
