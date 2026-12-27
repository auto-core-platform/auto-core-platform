import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import deFinance from '../../../../../locales/de/finance.json'
import type { PartCancellation } from '@/api/part-cancellations'
import type { PurchaseOrder } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import { LineItemsTable } from './PurchaseOrderLineItems'
import { usePurchaseOrderLineEditing } from './usePurchaseOrderLineEditing'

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
const deleteName = new RegExp(`^${deFinance.purchaseOrders.detail.deleteItem} `)

const order = (status: PurchaseOrder['status']) =>
  ({
    id: 'po-1',
    status,
    items: [
      {
        id: 'item-1',
        catalog_item_id: 'cat-1',
        quantity: 4,
        quantity_received: 0,
        unit_cost: 10,
        catalog_item: { sku: 'BP-1', name: 'Bremsbeläge', unit: 'pcs' },
        job_reservation: { workshopOrderId: 'wo-1', workshopOrderNumber: 'WO-2026-0003', status: 'ORDERED', plate: null, scheduledStartAt: null, toteCode: null },
      },
    ],
  }) as unknown as PurchaseOrder

const entry = (state: PartCancellation['state']) =>
  ({
    purchaseOrderItemId: 'item-1',
    purchaseOrderId: 'po-1',
    partName: 'Bremsbeläge',
    sku: 'BP-1',
    quantity: '4',
    unit: 'pcs',
    state,
    sent: true,
  }) as PartCancellation

let entries: PartCancellation[] = []
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })

beforeEach(() => {
  currentRole.value = 'ADMIN'
  entries = [entry('OPEN')]
  fetchMock.mockReset().mockImplementation((path: string, init?: RequestInit) => {
    if (init?.method === 'POST') return Promise.resolve(json({}))
    if (path.includes('/request-draft')) return Promise.resolve(json({ channel: 'PHONE', recipientEmail: null, text: '', waitingJobs: [] }))
    if (path.includes('/part-cancellations')) return Promise.resolve(json(entries))
    return Promise.resolve(json([]))
  })
})
afterEach(cleanup)

function Lines({ po }: { po: PurchaseOrder }) {
  const editing = usePurchaseOrderLineEditing(po, po.id)
  return <LineItemsTable po={po} highlightedRowId={null} poppedQtyRowId={null} editing={editing} editable />
}

function renderLines(status: PurchaseOrder['status']) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Lines po={order(status)} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const lineButton = () => screen.queryByRole('button', { name: text.lineCancel })
const listLoaded = () => waitFor(() => expect(fetchMock.mock.calls.some(([path]) => String(path).includes('/part-cancellations'))).toBe(true))

describe('AUT-3293 cancel one sent job line', () => {
  it('replaces delete by "Position stornieren" and sends the reason with the request', async () => {
    renderLines('SENT')

    fireEvent.click(await screen.findByRole('button', { name: text.lineCancel }))
    expect(screen.queryByRole('button', { name: deleteName })).toBeNull()

    fireEvent.change(await screen.findByLabelText(text.contact), { target: { value: 'Frau Huber' } })
    const submit = screen.getByRole('button', { name: text.markRequested })
    expect(submit).toHaveProperty('disabled', true)
    expect(screen.getByText(text.reasonMissing)).toBeTruthy()

    fireEvent.change(screen.getByLabelText(text.reason), { target: { value: 'Kunde verzichtet' } })
    fireEvent.click(submit)

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'POST')
      expect(post?.[0]).toBe('/api/part-cancellations/item-1/request')
      expect(JSON.parse((post?.[1] as RequestInit).body as string)).toMatchObject({ reason: 'Kunde verzichtet', channel: 'PHONE' })
    })
  })

  it('offers neither delete nor cancel while the request is already open', async () => {
    entries = [entry('REQUESTED')]
    renderLines('SENT')
    await listLoaded()

    expect(lineButton()).toBeNull()
    expect(screen.queryByRole('button', { name: deleteName })).toBeNull()
  })

  it('keeps delete on a draft and offers no line cancel', async () => {
    renderLines('DRAFT')

    expect(await screen.findByRole('button', { name: deleteName })).toBeTruthy()
    expect(lineButton()).toBeNull()
  })

  it('offers no line cancel to a technician', () => {
    currentRole.value = 'TECH'
    renderLines('SENT')

    expect(lineButton()).toBeNull()
  })
})
