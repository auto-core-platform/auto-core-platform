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
const outcomes = vi.hoisted(() => [] as unknown[])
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
    onCreate: (r: unknown) => unknown
  }) => (
    <div role="dialog">
      <span data-testid="prefill">{`${prefill.fromSiteId}|${prefill.part.sku}|${prefill.quantity}`}</span>
      <button
        type="button"
        onClick={() =>
          outcomes.push(
            onCreate({
              fromSiteId: prefill.fromSiteId,
              toSiteId: 'site-vie',
              lines: [{ catalogItemId: 'item-1', requestedQty: 1 }],
            }),
          )
        }
      >
        submit
      </button>
    </div>
  ),
}))

const item = { id: 'item-1', sku: 'AF-1012-HEL', name: 'Luftfilter', unit: 'pcs' }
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

// Happy path, empty and error states are covered end to end in e2e/inventory-other-sites.spec.ts.
describe('InventoryOtherSitesCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    outcomes.length = 0
  })

  /** Submits through the stubbed dialog and returns what the card answers it with. */
  async function submitPrefilledRequest() {
    otherSitesQuery.current = { data: [graz], isLoading: false, error: null }
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: /Umlagerung aus Graz/ }))
    fireEvent.click(screen.getByText('submit'))
    await waitFor(() => expect(outcomes).toHaveLength(1))
    const answer = await outcomes[0]
    expect(navigateMock).not.toHaveBeenCalled()
    return answer
  }

  it('answers a refused create with the failure text for the dialog and stays on the page', async () => {
    createMock.mutateAsync.mockRejectedValue({ status: 409 })
    await expect(submitPrefilledRequest()).resolves.toBe(deInventory.stockTransfers.create.failed)
    expect(toastMock.success).not.toHaveBeenCalled()
  })

  it('answers a lost response with "not confirmed"', async () => {
    createMock.mutateAsync.mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(submitPrefilledRequest()).resolves.toBe(deInventory.stockTransfers.create.createUnconfirmed)
  })

  it('hides the action without transfer permission', () => {
    otherSitesQuery.current = { data: [graz], isLoading: false, error: null }
    renderCard(false)
    expect(screen.getByText('Graz: 12 Stk.')).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('renders nothing while loading', () => {
    otherSitesQuery.current = { data: undefined, isLoading: true, error: null }
    const { container } = renderCard()
    expect(container).toBeEmptyDOMElement()
  })
})
