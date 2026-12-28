import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SalesOrderScannerCard } from './sales-order-detail-sections'
import { deSales } from '@/test/de-sales'
import type { SalesOrder } from '@/api/types'

const order = (overrides: Partial<SalesOrder>) => ({ id: 'so-1', ...overrides }) as SalesOrder

describe('SalesOrderScannerCard (AUT-1205)', () => {
  it('shows a QR code of the scanner number with the number as text', () => {
    render(<SalesOrderScannerCard order={order({ scanner_number: 'S:SO-2026-0001' })} />)

    expect(screen.getByText(deSales.orders.detail.scannerCode)).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'S:SO-2026-0001' })).toHaveAttribute('data-qr-value', 'S:SO-2026-0001')
    expect(screen.getByText('S:SO-2026-0001', { selector: 'div' })).toBeInTheDocument()
  })

  it.each([undefined, 'S:AUFTRAG-Ä'])('renders nothing for the scanner number %s', (scanner_number) => {
    const { container } = render(<SalesOrderScannerCard order={order({ scanner_number })} />)

    expect(container).toBeEmptyDOMElement()
  })
})
