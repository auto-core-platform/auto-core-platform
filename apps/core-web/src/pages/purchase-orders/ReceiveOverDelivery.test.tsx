import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { PurchaseOrderItem } from '@/api/types'
import { changeUiLanguage } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import { OverDeliveryNote } from './ReceiveOverDelivery'

registerGermanUiForTests()

// The API sends Prisma decimals as strings ("2"), not numbers.
function apiItem(over: { accepted?: string; rejected?: string }): PurchaseOrderItem {
  return {
    id: 'item-1',
    quantity_over_accepted: over.accepted ?? '0',
    quantity_rejected: over.rejected ?? '0',
  } as unknown as PurchaseOrderItem
}

describe('OverDeliveryNote (AUT-2429)', () => {
  afterEach(cleanup)

  it('shows the accepted over-delivery text for a string quantity from the API', () => {
    render(<OverDeliveryNote item={apiItem({ accepted: '2' })} />)
    const note = screen.getByTestId('over-delivery-note-item-1')
    expect(note).toHaveTextContent('2 Stück Mehrlieferung angenommen')
    expect(note.textContent).not.toContain('purchaseOrders.detail')
  })

  it('shows the returned text for a string quantity from the API', () => {
    render(<OverDeliveryNote item={apiItem({ rejected: '2' })} />)
    expect(screen.getByTestId('over-delivery-note-item-1')).toHaveTextContent('2 Stück an Lieferant zurückgesendet')
  })

  it('uses the singular for "1" and decimal strings like "2.000"', async () => {
    render(<OverDeliveryNote item={apiItem({ accepted: '1.000', rejected: '2.000' })} />)
    const note = screen.getByTestId('over-delivery-note-item-1')
    expect(note).toHaveTextContent('1 Stück Mehrlieferung angenommen')
    expect(note).toHaveTextContent('2 Stück an Lieferant zurückgesendet')
  })

  it('renders English text for string quantities', async () => {
    await changeUiLanguage('en')
    render(<OverDeliveryNote item={apiItem({ accepted: '2', rejected: '2' })} />)
    const note = screen.getByTestId('over-delivery-note-item-1')
    expect(note.textContent).not.toContain('purchaseOrders.detail')
    expect(note.textContent).toMatch(/2/)
  })

  it('renders nothing for zero strings', () => {
    render(<OverDeliveryNote item={apiItem({})} />)
    expect(screen.queryByTestId('over-delivery-note-item-1')).not.toBeInTheDocument()
  })
})
