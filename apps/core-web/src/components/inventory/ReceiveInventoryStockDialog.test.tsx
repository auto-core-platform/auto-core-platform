import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import deInventory from '../../../../../locales/de/inventory.json'
import { ReceiveInventoryStockDialog } from './ReceiveInventoryStockDialog'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))

const receive = deInventory.dialogs.receiveStock

function jsonResponse(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) } as Response
}

let receiveBodies: unknown[]

function mockApi(defaultLocationId: string | null) {
  receiveBodies = []
  vi.mocked(fetchWithAuth).mockImplementation((input, init) => {
    const url = String(input)
    if (url.includes('/locations')) {
      return Promise.resolve(
        jsonResponse([
          { id: 'bin-a', name: 'Fach A', code: 'A', type: 'bin' },
          { id: 'bin-b', name: 'Fach B', code: 'B', type: 'bin' },
        ]),
      )
    }
    if (init?.method === 'POST' && url.endsWith('/receive')) {
      receiveBodies.push(JSON.parse(String(init.body)))
      return Promise.resolve(jsonResponse({}, 201))
    }
    if (url.endsWith('/api/inventory/item-1')) {
      return Promise.resolve(
        jsonResponse({ id: 'item-1', sku: 'S', name: 'N', default_location_id: defaultLocationId, revision: 1 }),
      )
    }
    return Promise.resolve(jsonResponse({}))
  })
}

function renderDialog() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <ReceiveInventoryStockDialog itemId="item-1" open onOpenChange={vi.fn()} />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
})
afterEach(() => {
  vi.clearAllMocks()
})

describe('ReceiveInventoryStockDialog default bin', () => {
  it('WHEN the article has a default bin THEN "Lagerplatz" is prefilled and marked, and the receipt posts it', async () => {
    mockApi('bin-b')
    renderDialog()

    await waitFor(() => expect(screen.getByRole('combobox')).toHaveTextContent('Fach B'))
    expect(screen.getByText(receive.defaultBin)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(receive.quantity), { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: receive.submit }))

    await waitFor(() => expect(receiveBodies).toEqual([{ locationId: 'bin-b', quantity: 2 }]))
  })

  it('WHEN the article has no default bin THEN the selection stays empty', async () => {
    mockApi(null)
    renderDialog()

    expect(await screen.findByRole('combobox')).toHaveTextContent(receive.selectBin)
    expect(screen.queryByText(receive.defaultBin)).not.toBeInTheDocument()
  })
})
