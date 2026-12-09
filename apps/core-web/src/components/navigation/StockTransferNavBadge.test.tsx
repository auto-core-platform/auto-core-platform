import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { StockTransferNavBadge } from './StockTransferNavBadge'

const openSteps = vi.hoisted(() => ({ data: undefined as number | undefined }))
vi.mock('@/api/stock-transfers', () => ({ useStockTransferOpenSteps: () => ({ data: openSteps.data }) }))

registerGermanUiForTests()
afterEach(cleanup)

function renderBadge() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <StockTransferNavBadge activeSiteId="vie" />
    </QueryClientProvider>,
  )
}

describe('StockTransferNavBadge', () => {
  it.each([
    [1, '1 offener Schritt'],
    [3, '3 offene Schritte'],
  ])('shows %i open steps with the accessible name "%s"', (count, name) => {
    openSteps.data = count
    renderBadge()
    expect(screen.getByLabelText(name).textContent).toBe(String(count))
  })

  it.each([0, undefined])('renders nothing for %s', (count) => {
    openSteps.data = count
    expect(renderBadge().container.textContent).toBe('')
  })
})
