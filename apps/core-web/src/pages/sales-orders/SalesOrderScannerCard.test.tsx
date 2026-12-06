import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SalesOrderScannerCard } from './sales-order-detail-sections'
import { deSales } from '@/test/de-sales'
import type { SalesOrder } from '@/api/types'

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 1"><rect width="10" height="1"/></svg>'
const order = (overrides: Partial<SalesOrder>) => ({ id: 'so-1', ...overrides }) as SalesOrder

describe('SalesOrderScannerCard (AUT-1205)', () => {
  it('shows the Code 128 image with the scanner number as text and alt', () => {
    render(<SalesOrderScannerCard order={order({ scanner_number: 'S:SO-2026-0001', scanner_barcode_svg: SVG })} />)

    expect(screen.getByText(deSales.orders.detail.scannerCode)).toBeInTheDocument()
    const image = screen.getByRole('img', { name: 'S:SO-2026-0001' })
    expect(image.getAttribute('src')).toMatch(/^data:image\/svg\+xml;charset=utf-8,%3Csvg/)
    expect(screen.getByText('S:SO-2026-0001', { selector: 'div' })).toBeInTheDocument()
  })

  it('renders nothing when the API has no barcode for the number', () => {
    const { container } = render(
      <SalesOrderScannerCard order={order({ scanner_number: 'S:AUFTRAG-Ä', scanner_barcode_svg: null })} />,
    )

    expect(container).toBeEmptyDOMElement()
  })
})
