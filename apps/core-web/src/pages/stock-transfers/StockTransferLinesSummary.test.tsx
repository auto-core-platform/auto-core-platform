import { fireEvent, render, screen } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it } from 'vitest'
import { createInstance } from 'i18next'
import deInventory from '../../../../../locales/de/inventory.json'
import { StockTransferLinesSummary, transferLineLabel } from './StockTransferLinesSummary'

const i18n = createInstance()
await i18n.init({ lng: 'de', resources: { de: { inventory: deInventory } }, defaultNS: 'inventory' })

type Lines = Parameters<typeof StockTransferLinesSummary>[0]['lines']
const line = (id: string, sku: string | null, name: string | null, qty: string) =>
  ({ id, catalogItemId: `cat-${id}`, sku, name, requestedQty: qty }) as Lines[number]

const renderSummary = (lines: Lines) =>
  render(
    <I18nextProvider i18n={i18n}>
      <StockTransferLinesSummary lines={lines} />
    </I18nextProvider>,
  )

describe('StockTransferLinesSummary', () => {
  it('shows part number and quantity of a single position without a more-link', () => {
    renderSummary([line('1', 'OF-1007-MAH', 'Ölfilter', '3.000')])
    expect(screen.getByText('OF-1007-MAH × 3').textContent).toBe('OF-1007-MAH × 3')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('falls back to the catalog id when the part number is missing', () => {
    expect(transferLineLabel(line('1', null, null, '1.500'))).toBe('cat-1 × 1,5')
  })

  it('shows the first position and opens the full list behind "+2 weitere"', () => {
    renderSummary([
      line('1', 'OF-1007-MAH', 'Ölfilter', '3.000'),
      line('2', 'BP-2', 'Bremsbelag', '2.000'),
      line('3', 'ZK-3', 'Zündkerze', '4.000'),
    ])
    expect(screen.queryByText('BP-2 × 2')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '+2 weitere' }))
    const popup = screen.getByText('Alle Teile').parentElement
    expect(popup?.textContent).toBe('Alle TeileOF-1007-MAH × 3ÖlfilterBP-2 × 2BremsbelagZK-3 × 4Zündkerze')
  })

  it('renders nothing for a transfer without positions', () => {
    const { container } = renderSummary([])
    expect(container.textContent).toBe('')
  })
})
