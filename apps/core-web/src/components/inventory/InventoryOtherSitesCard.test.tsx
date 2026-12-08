import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import deInventory from '../../../../../locales/de/inventory.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { InventoryOtherSitesCard } from './InventoryOtherSitesCard'

registerGermanUiForTests()

const otherSitesQuery = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
}))
const createMock = vi.hoisted(() => ({ mutateAsync: vi.fn() }))
const navigateMock = vi.hoisted(() => vi.fn())
const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('@/api/inventory', () => ({
  useInventoryStockOtherSites: () => otherSitesQuery.current,
}))
vi.mock('@/api/stock-transfers', () => ({
  useCreateStockTransfer: () => createMock,
}))
vi.mock('sonner', () => ({ toast: toastMock }))
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useNavigate: () => navigateMock,
}))
vi.mock('@/pages/stock-transfers/StockTransferCreateDialog', () => ({
  StockTransferCreateDialog: ({
    prefill,
    onCreate,
  }: {
    prefill: { fromSiteId: string; part: { sku: string }; quantity: string }
    onCreate: (r: unknown) => void
  }) => (
    <div role="dialog">
      <span data-testid="prefill">{`${prefill.fromSiteId}|${prefill.part.sku}|${prefill.quantity}`}</span>
      <button
        type="button"
        onClick={() =>
          onCreate({
            fromSiteId: prefill.fromSiteId,
            toSiteId: 'site-vie',
            lines: [{ catalogItemId: 'item-1', requestedQty: 1 }],
          })
        }
      >
        submit
      </button>
    </div>
  ),
}))

const text = deInventory.otherSites
const item = { id: 'item-1', sku: 'AF-1012-HEL', name: 'Luftfilter' }
const graz = {
  site_id: 'site-grz',
  site_code: 'GRZ',
  site_name: 'Graz',
  quantity_available: 12,
}

function renderCard(canRequest = true) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <InventoryOtherSitesCard item={item} canRequest={canRequest} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('InventoryOtherSitesCard', () => {
  beforeEach(() => vi.clearAllMocks())

  it('shows stock per other site and opens the transfer prefilled with part and source site', () => {
    otherSitesQuery.current = { data: [graz], isLoading: false, error: null }
    renderCard()
    expect(screen.getByText('Graz: 12 Stk.')).toBeInTheDocument()
    fireEvent.click(
      screen.getByRole('button', {
        name: text.requestAria.replace('{{site}}', 'Graz'),
      }),
    )
    expect(screen.getByTestId('prefill')).toHaveTextContent('site-grz|AF-1012-HEL|1')
  })

  it('creates the transfer and opens it', async () => {
    otherSitesQuery.current = { data: [graz], isLoading: false, error: null }
    createMock.mutateAsync.mockResolvedValue({ id: 'tr-1' })
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: /Umlagerung aus Graz/ }))
    fireEvent.click(screen.getByText('submit'))
    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith('/stock-transfers/tr-1'))
    expect(createMock.mutateAsync).toHaveBeenCalledWith({
      fromSiteId: 'site-grz',
      toSiteId: 'site-vie',
      lines: [{ catalogItemId: 'item-1', requestedQty: 1 }],
    })
  })

  it('reports a failed create and stays on the page', async () => {
    otherSitesQuery.current = { data: [graz], isLoading: false, error: null }
    createMock.mutateAsync.mockRejectedValue(new Error('nope'))
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: /Umlagerung aus Graz/ }))
    fireEvent.click(screen.getByText('submit'))
    await waitFor(() => expect(toastMock.error).toHaveBeenCalled())
    expect(navigateMock).not.toHaveBeenCalled()
  })

  it('hides the action without transfer permission', () => {
    otherSitesQuery.current = { data: [graz], isLoading: false, error: null }
    renderCard(false)
    expect(screen.getByText('Graz: 12 Stk.')).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('renders nothing while loading or when no other site has stock', () => {
    otherSitesQuery.current = { data: undefined, isLoading: true, error: null }
    const { container, rerender } = renderCard()
    expect(container).toBeEmptyDOMElement()
    otherSitesQuery.current = { data: [], isLoading: false, error: null }
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <InventoryOtherSitesCard item={item} canRequest />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the failure message when the query fails', () => {
    otherSitesQuery.current = {
      data: undefined,
      isLoading: false,
      error: new Error('x'),
    }
    renderCard()
    expect(screen.getByRole('alert')).toHaveTextContent(text.failed)
  })
})
