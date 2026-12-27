import { QueryClient, QueryClientProvider, useIsFetching } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import deFinance from '../../../../../locales/de/finance.json'
import type { OnOrderPart, PartCancellation } from '@/api/part-cancellations'
import { registerGermanUiForTests } from '@/test/german-ui'
import { OnOrderRemoveDialog } from './OnOrderRemoveDialog'
import { PartCancellationsCard } from './PartCancellationsCard'
import { useOnOrderLineRemoval } from './use-on-order-line-removal'

registerGermanUiForTests()

const currentRole = vi.hoisted(() => ({ value: 'ADMIN' as 'ADMIN' | 'TECH' }))
const fetchMock = vi.hoisted(() => vi.fn())

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(currentRole.value) }
})
vi.mock('@/api/client', async () => ({
  ...(await vi.importActual<typeof import('@/api/client')>('@/api/client')),
  fetchWithAuth: fetchMock,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const text = deFinance.partCancellation

const entry = (patch: Partial<PartCancellation> = {}): PartCancellation => ({
  purchaseOrderItemId: 'item-1',
  purchaseOrderId: 'po-1',
  purchaseOrderNumber: 'PO-2026-0007',
  vendorName: 'Stahlgruber',
  sku: 'BP-1',
  partName: 'Bremsbeläge',
  quantity: '1',
  unit: 'pcs',
  state: 'OPEN',
  sent: true,
  abandoned: true,
  origin: { type: 'WORKSHOP', id: 'wo-1', number: 'WO-2026-0003' },
  wish: 'CANCEL',
  expectedDate: null,
  channel: null,
  contactName: null,
  requestedAt: null,
  costAmount: null,
  costNote: null,
  reason: null,
  ...patch,
})

const draft = {
  channel: 'EMAIL',
  recipientEmail: 'teile@lieferant.example',
  text: 'Bitte Position BP-1 stornieren.',
  waitingJobs: [{ workshopTaskLineItemId: 'line-2', orderNumber: 'WO-2026-0009' }],
}

let entries: PartCancellation[] = []
let listFails = false

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

beforeEach(() => {
  currentRole.value = 'ADMIN'
  entries = [entry()]
  listFails = false
  fetchMock.mockReset().mockImplementation((path: string, init?: RequestInit) => {
    if (init?.method === 'POST') return Promise.resolve(json({}))
    if (path.includes('/request-draft')) return Promise.resolve(json(draft))
    return Promise.resolve(listFails ? json({ message: 'boom' }, 500) : json(entries))
  })
})
afterEach(cleanup)

function providers({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  )
}

const renderCard = () => render(<PartCancellationsCard />, { wrapper: providers })
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const posted = () =>
  fetchMock.mock.calls
    .filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')
    .map(([path, init]) => [path as string, JSON.parse((init as RequestInit).body as string) as unknown])

describe('PartCancellationsCard (AUT-4593)', () => {
  it('shows an open part with supplier, job and the four decisions', async () => {
    renderCard()

    expect(await screen.findByText(/Bremsbeläge/)).toBeInTheDocument()
    expect(screen.getByText('Stahlgruber')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'WO-2026-0003' })).toHaveAttribute('href', '/workshop/orders/wo-1')
    expect(screen.getByText(text.wish.CANCEL)).toBeInTheDocument()
    for (const name of [text.request, text.keep, text.reassign, text.returnLater]) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument()
    }
  })

  it('renders nothing without entries', async () => {
    entries = []
    const view = renderCard()

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    await act(async () => {})
    expect(view.container).toBeEmptyDOMElement()
  })

  it('says when the list cannot be loaded', async () => {
    listFails = true
    renderCard()

    expect(await screen.findByRole('alert')).toHaveTextContent(text.loadFailed)
  })

  it('loads nothing for a role that may not order parts', async () => {
    currentRole.value = 'TECH'
    renderCard()
    await act(async () => {})

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('records keep for stock', async () => {
    renderCard()
    await screen.findByText(/Bremsbeläge/)

    click(text.keep)

    await waitFor(() => expect(posted()).toEqual([['/api/part-cancellations/item-1/decide', { decision: 'KEEP_STOCK' }]]))
  })

  it('e-mails the request to the supplier', async () => {
    renderCard()
    await screen.findByText(/Bremsbeläge/)

    click(text.request)
    expect(await screen.findByDisplayValue('teile@lieferant.example')).toBeInTheDocument()
    click(text.send)

    await waitFor(() =>
      expect(posted()).toEqual([
        ['/api/part-cancellations/item-1/request', { channel: 'EMAIL', language: 'de', recipientEmail: 'teile@lieferant.example' }],
      ]),
    )
  })

  it('asks for a name before a phone request counts', async () => {
    renderCard()
    await screen.findByText(/Bremsbeläge/)
    click(text.request)
    await screen.findByDisplayValue('teile@lieferant.example')

    fireEvent.click(screen.getByRole('radio', { name: text.channel.PHONE }))
    expect(screen.getByRole('button', { name: text.markRequested })).toBeDisabled()
    expect(screen.getByText(text.contactMissing)).toBeInTheDocument()
    fireEvent.change(screen.getByRole('textbox', { name: new RegExp(text.contact) }), { target: { value: 'Huber' } })
    click(text.markRequested)

    await waitFor(() =>
      expect(posted()).toEqual([['/api/part-cancellations/item-1/request', { channel: 'PHONE', language: 'de', contactName: 'Huber' }]]),
    )
  })

  it('offers the text to copy for the portal', async () => {
    renderCard()
    await screen.findByText(/Bremsbeläge/)
    click(text.request)
    await screen.findByDisplayValue('teile@lieferant.example')

    fireEvent.click(screen.getByRole('radio', { name: text.channel.PORTAL }))

    expect(screen.getByRole('textbox', { name: text.portalText })).toHaveValue(draft.text)
  })

  it('records a refusal with the supplier costs as a note', async () => {
    entries = [entry({ state: 'REQUESTED', channel: 'PHONE', contactName: 'Huber' })]
    renderCard()
    await screen.findByText(/Huber/)

    click(text.refused)
    expect(await screen.findByText(text.becomesStock)).toBeInTheDocument()
    fireEvent.change(screen.getByRole('textbox', { name: text.cost }), { target: { value: '12,50' } })
    click(text.save)

    await waitFor(() =>
      expect(posted()).toEqual([['/api/part-cancellations/item-1/answer', { answer: 'REFUSED', costAmount: 12.5 }]]),
    )
  })

  it('offers the complaint when billed goods are cancelled and repeats the answer with it (AUT-4594)', async () => {
    entries = [entry({ state: 'REQUESTED', channel: 'PHONE', contactName: 'Huber' })]
    const base = fetchMock.getMockImplementation()!
    let refused = false
    fetchMock.mockImplementation((path: string, init?: RequestInit) => {
      if (init?.method === 'POST' && !refused) {
        refused = true
        return Promise.resolve(json({ code: 'PURCHASE_ORDER_BILLED_NOT_RECEIVED', params: { quantity: '4' } }, 409))
      }
      return base(path, init)
    })
    renderCard()
    await screen.findByText(/Huber/)

    click(text.confirmed)
    click(text.save)
    await screen.findByTestId('billed-goods-complaint')
    click(deFinance.purchaseBills.differences.openComplaint)

    await waitFor(() =>
      expect(posted().at(-1)).toEqual([
        '/api/part-cancellations/item-1/answer',
        { answer: 'CONFIRMED', complaintForBilledGoods: true },
      ]),
    )
  })

  it('refuses unreadable costs with a reason', async () => {
    entries = [entry({ state: 'REQUESTED', channel: 'EMAIL' })]
    renderCard()
    await screen.findByText(/Bremsbeläge/)
    click(text.confirmed)

    fireEvent.change(await screen.findByRole('textbox', { name: text.cost }), { target: { value: 'viel' } })

    expect(screen.getByRole('button', { name: text.save })).toBeDisabled()
    expect(screen.getByText(text.costInvalid)).toBeInTheDocument()
  })

  it('assigns the part to a waiting job', async () => {
    renderCard()
    await screen.findByText(/Bremsbeläge/)

    click(text.reassign)
    expect(await screen.findByText('WO-2026-0009')).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: text.reassign }).at(-1)!)

    await waitFor(() =>
      expect(posted()).toEqual([['/api/part-cancellations/item-1/decide', { decision: 'REASSIGN', workshopTaskLineItemId: 'line-2' }]]),
    )
  })

  it.each(['ARRIVED', 'REFUSED'] as const)('shows the hint of a %s entry until it is acknowledged', async (state) => {
    entries = [entry({ state })]
    renderCard()

    expect(await screen.findByRole('status')).toHaveTextContent(text.hint[state])
    click(text.done)

    await waitFor(() => expect(posted()).toEqual([['/api/part-cancellations/item-1/decide', { decision: 'ACKNOWLEDGE' }]]))
  })
})

const onOrderPart: OnOrderPart = {
  purchaseOrderItemId: 'item-1',
  workshopLineItemId: 'line-1',
  salesOrderItemId: null,
  partName: 'Bremsbeläge',
  sku: 'BP-1',
  vendorName: 'Stahlgruber',
  state: 'ORDERED',
  expectedDate: null,
  quantity: '1',
  unit: 'pcs',
}

describe('removing a part line that is on order (AUT-4593)', () => {
  function Harness({ lineId, onRemove }: { lineId: string; onRemove: () => void }) {
    const removal = useOnOrderLineRemoval({ workshopOrderId: 'wo-1' }, true)
    const fetching = useIsFetching()
    return (
      <>
        <button type="button" disabled={fetching > 0} onClick={() => removal.remove(lineId, onRemove)}>
          remove
        </button>
        <OnOrderRemoveDialog {...removal.dialog} />
      </>
    )
  }

  beforeEach(() => {
    fetchMock.mockImplementation((_path: string, init?: RequestInit) =>
      Promise.resolve(init?.method === 'POST' ? json({}) : json([onOrderPart])),
    )
  })

  const renderHarness = async (lineId: string) => {
    const onRemove = vi.fn()
    render(<Harness lineId={lineId} onRemove={onRemove} />, { wrapper: providers })
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    // The click counts only once the on-order lines are there.
    await waitFor(() => expect(screen.getByRole('button', { name: 'remove' })).toBeEnabled())
    click('remove')
    return onRemove
  }

  it('asks first and sends the wish to the parts department', async () => {
    const onRemove = await renderHarness('line-1')

    expect(screen.getByText(/Stahlgruber/)).toBeInTheDocument()
    expect(onRemove).not.toHaveBeenCalled()
    click(text.removeLine)

    expect(onRemove).toHaveBeenCalledOnce()
    await waitFor(() =>
      expect(posted()).toEqual([['/api/part-cancellations/wish', { purchaseOrderItemIds: ['item-1'], wish: 'CANCEL' }]]),
    )
  })

  it('removes a line that is not on order at once', async () => {
    const onRemove = await renderHarness('other-line')

    expect(onRemove).toHaveBeenCalledOnce()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })
})
