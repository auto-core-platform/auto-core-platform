import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { StockTransferNavBadge } from './StockTransferNavBadge'

const transfers = vi.hoisted(() => ({ data: undefined as unknown }))
vi.mock('@/api/stock-transfers', () => ({ useStockTransfers: () => ({ data: transfers.data }) }))

registerGermanUiForTests()
afterEach(cleanup)

function renderBadge(siteId: string | null) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <StockTransferNavBadge activeSiteId={siteId} />
    </QueryClientProvider>,
  )
}

describe('StockTransferNavBadge', () => {
  it('shows the open steps of the active site with an accessible name', () => {
    transfers.data = [
      { status: 'REQUESTED', fromSiteId: 'vie', toSiteId: 'gra' },
      { status: 'SHIPPED', fromSiteId: 'vie', toSiteId: 'gra' },
    ]
    renderBadge('vie')
    expect(screen.getByLabelText('1 offene Schritte').textContent).toBe('1')
  })

  it('renders nothing for an empty list or while loading', () => {
    transfers.data = []
    expect(renderBadge('vie').container.textContent).toBe('')
    cleanup()
    transfers.data = undefined
    expect(renderBadge('vie').container.textContent).toBe('')
  })
})
