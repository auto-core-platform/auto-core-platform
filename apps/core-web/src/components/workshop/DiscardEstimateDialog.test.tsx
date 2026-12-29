import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import { DiscardEstimateDialog } from './DiscardEstimateDialog'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function mockApi(orderCancellable: boolean, post: () => Response) {
  vi.mocked(fetchWithAuth).mockImplementation(async (_url, init) =>
    init?.method === 'POST' ? post() : json({ orderCancellable, orderNumber: 'WO-7' }),
  )
}

const onClose = vi.fn()

function renderDialog() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DiscardEstimateDialog target={{ version_id: 'ver-1', estimate_number: 'KV-1' }} onClose={onClose} />
    </QueryClientProvider>,
  )
}

const confirmButton = () => screen.getByRole('button', { name: 'Entwurf verwerfen' })
const postedBody = () => {
  const call = vi.mocked(fetchWithAuth).mock.calls.find(([, init]) => init?.method === 'POST')
  return { url: call?.[0], body: JSON.parse(String(call?.[1]?.body)) as unknown }
}

describe('DiscardEstimateDialog (AUT-3893)', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(cleanup)

  it('asks about the empty order and cancels it with the draft', async () => {
    mockApi(true, () => json({ orderId: 'o1', orderCancelled: true }))
    renderDialog()

    expect(await screen.findByRole('checkbox', { name: 'Leeren Auftrag WO-7 auch stornieren' })).toBeChecked()
    fireEvent.click(confirmButton())

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(postedBody()).toEqual({
      url: '/api/workshop/estimates/ver-1/discard',
      body: { cancelEmptyOrder: true },
    })
  })

  it('keeps the order when the advisor unticks the question', async () => {
    mockApi(true, () => json({ orderId: 'o1', orderCancelled: false }))
    renderDialog()

    fireEvent.click(await screen.findByRole('checkbox'))
    fireEvent.click(confirmButton())

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(postedBody().body).toEqual({ cancelEmptyOrder: false })
  })

  it('does not ask about an order that holds work', async () => {
    mockApi(false, () => json({ orderId: 'o1', orderCancelled: false }))
    renderDialog()

    await waitFor(() => expect(confirmButton()).toBeEnabled())
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('stays open and shows why when the version was sent in the meantime', async () => {
    mockApi(false, () => json({ code: 'ESTIMATE_NOT_DISCARDABLE', message: 'x' }, 409))
    renderDialog()

    await waitFor(() => expect(confirmButton()).toBeEnabled())
    fireEvent.click(confirmButton())

    expect(await screen.findByRole('alert')).toHaveTextContent('Nur ein nie gesendeter Entwurf kann verworfen werden.')
    expect(onClose).not.toHaveBeenCalled()
  })
})
