import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { InventoryOtherSitesCard } from './InventoryOtherSitesCard'

const { useOtherSites } = vi.hoisted(() => ({ useOtherSites: vi.fn() }))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${Object.values(values).join(' ')}` : key),
  }),
}))
vi.mock('@/api/inventory', () => ({ useInventoryStockOtherSites: useOtherSites }))
vi.mock('@/pages/stock-transfers/StockTransferCreateDialog', () => ({ StockTransferCreateDialog: () => null }))
vi.mock('@/pages/stock-transfers/useStockTransferPendingCreate', () => ({ useStockTransferSubmit: () => ({}) }))

const item = { id: 'item-1', sku: 'AF-1012', name: 'Luftfilter', unit: 'pcs' }
const renderCard = () => render(<InventoryOtherSitesCard item={item} canRequest />)

describe('InventoryOtherSitesCard', () => {
  beforeEach(() => useOtherSites.mockReset())

  it('WHEN another site has stock THEN the card shows its sum and offers a transfer request', () => {
    useOtherSites.mockReturnValue({
      data: [{ site_id: 'site-vie', site_code: 'VIE', site_name: 'Wien', quantity_available: 11 }],
      isLoading: false,
      error: null,
    })
    renderCard()
    expect(screen.getByTestId('other-site-row')).toHaveTextContent('otherSites.siteQuantity Wien 11')
    expect(screen.getByRole('button', { name: 'otherSites.requestAria Wien' })).toBeEnabled()
  })

  it('WHEN no other site has stock THEN there is no card', () => {
    useOtherSites.mockReturnValue({ data: [], isLoading: false, error: null })
    expect(renderCard().container).toBeEmptyDOMElement()
  })

  it('WHEN loading the stock fails THEN the card says so', () => {
    useOtherSites.mockReturnValue({ data: undefined, isLoading: false, error: new Error('boom') })
    renderCard()
    expect(screen.getByRole('alert')).toHaveTextContent('otherSites.failed')
  })
})
